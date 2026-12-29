import { NextRequest, NextResponse } from "next/server";
import { getAdminMessaging } from "@/lib/firebase-admin";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

const FCM_BATCH_SIZE = 500;

function chunkArray<T>(items: T[], size: number): T[][] {
    const chunks: T[][] = [];
    for (let i = 0; i < items.length; i += size) {
        chunks.push(items.slice(i, i + size));
    }
    return chunks;
}

export async function POST(req: NextRequest) {
    try {
        const authHeader = req.headers.get("authorization");
        if (!authHeader?.startsWith("Bearer ")) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const jwt = authHeader.slice(7).trim();
        const supabaseAdmin = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!
        );

        const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(jwt);
        if (authError || !user) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const { data: profile } = await supabaseAdmin
            .from("profiles")
            .select("role")
            .eq("id", user.id)
            .single();

        if (!profile || !["admin", "operator"].includes(profile.role)) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const body = await req.json();
        const title = typeof body?.title === "string" ? body.title.trim() : "";
        const message = typeof body?.message === "string" ? body.message.trim() : "";
        const targetUrl = typeof body?.url === "string" && body.url.trim() ? body.url.trim() : "/";

        if (!title || !message) {
            return NextResponse.json({ error: "Title and message are required" }, { status: 400 });
        }

        // 1. Create in-app notifications for registered users (optional history in NotificationBell)
        const { data: allProfiles } = await supabaseAdmin
            .from("profiles")
            .select("id");

        let inAppCount = 0;
        if (allProfiles && allProfiles.length > 0) {
            const records = allProfiles.map((p) => ({
                user_id: p.id,
                title,
                message,
                type: "admin_broadcast",
                data: { source: "admin_broadcast", url: targetUrl },
                is_read: false,
            }));

            for (const batch of chunkArray(records, 500)) {
                const { error: insertError } = await supabaseAdmin
                    .from("notifications")
                    .insert(batch);
                if (insertError) {
                    console.error("Error inserting in-app broadcast notifications:", insertError);
                } else {
                    inAppCount += batch.length;
                }
            }
        }

        // 2. Fetch ALL FCM tokens (registered users AND anonymous main-page visitors)
        const { data: tokensData, error: tokensError } = await supabaseAdmin
            .from("fcm_tokens")
            .select("token, platform");

        if (tokensError) {
            console.error("Error fetching fcm_tokens:", tokensError);
            return NextResponse.json({ error: tokensError.message }, { status: 500 });
        }

        if (!tokensData || tokensData.length === 0) {
            return NextResponse.json({
                success: true,
                totalTokens: 0,
                webSent: 0,
                nativeSent: 0,
                inAppCount,
            });
        }

        const webTokens = Array.from(new Set(tokensData.filter((t) => t.platform === "web").map((t) => t.token)));
        const nativeTokens = Array.from(new Set(tokensData.filter((t) => t.platform !== "web").map((t) => t.token)));

        const adminMessaging = getAdminMessaging();
        const failedTokens: string[] = [];
        let webSent = 0;
        let nativeSent = 0;

        // 3a. Send to all Web tokens (guests + logged-in web users)
        for (const batch of chunkArray(webTokens, FCM_BATCH_SIZE)) {
            const webResponse = await adminMessaging.sendEachForMulticast({
                tokens: batch,
                notification: {
                    title,
                    body: message,
                },
                webpush: {
                    notification: {
                        icon: "/logo.png",
                        badge: "/logo.png",
                    },
                    fcmOptions: {
                        link: targetUrl,
                    },
                },
                data: {
                    type: "admin_broadcast",
                    url: targetUrl,
                },
            } as any);

            webSent += webResponse.successCount;
            if (webResponse.failureCount > 0) {
                webResponse.responses.forEach((resp, idx) => {
                    if (!resp.success) {
                        failedTokens.push(batch[idx]);
                    }
                });
            }
        }

        // 3b. Send to all Native tokens
        for (const batch of chunkArray(nativeTokens, FCM_BATCH_SIZE)) {
            const nativeResponse = await adminMessaging.sendEachForMulticast({
                tokens: batch,
                notification: {
                    title,
                    body: message,
                },
                data: {
                    type: "admin_broadcast",
                    url: targetUrl,
                },
            } as any);

            nativeSent += nativeResponse.successCount;
            if (nativeResponse.failureCount > 0) {
                nativeResponse.responses.forEach((resp, idx) => {
                    if (!resp.success) {
                        failedTokens.push(batch[idx]);
                    }
                });
            }
        }

        if (failedTokens.length > 0) {
            await supabaseAdmin.from("fcm_tokens").delete().in("token", failedTokens);
        }

        return NextResponse.json({
            success: true,
            totalTokens: webTokens.length + nativeTokens.length,
            webSent,
            nativeSent,
            inAppCount,
        });
    } catch (error: any) {
        console.error("Error in broadcast route:", error);
        return NextResponse.json({ error: error.message || "Internal server error" }, { status: 500 });
    }
}
