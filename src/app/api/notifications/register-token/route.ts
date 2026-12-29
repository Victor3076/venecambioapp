import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

const ALLOWED_PLATFORMS = new Set(["web", "android", "ios"]);

export async function POST(req: NextRequest) {
    try {
        const body = await req.json();
        const token = typeof body?.token === "string" ? body.token.trim() : "";
        const platform = typeof body?.platform === "string" ? body.platform.trim().toLowerCase() : "web";

        if (!token || token.length < 10) {
            return NextResponse.json({ error: "Invalid FCM token" }, { status: 400 });
        }

        if (!ALLOWED_PLATFORMS.has(platform)) {
            return NextResponse.json({ error: "Invalid platform" }, { status: 400 });
        }

        const supabaseAdmin = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!
        );

        // Optionally resolve authenticated user from Bearer token
        let userId: string | null = null;
        const authHeader = req.headers.get("authorization");
        if (authHeader?.startsWith("Bearer ")) {
            const jwt = authHeader.slice(7).trim();
            if (jwt) {
                const { data: { user } } = await supabaseAdmin.auth.getUser(jwt);
                if (user) {
                    userId = user.id;
                }
            }
        }

        const now = new Date().toISOString();

        if (userId) {
            const { error } = await supabaseAdmin
                .from("fcm_tokens")
                .upsert(
                    {
                        token,
                        user_id: userId,
                        platform,
                        last_active: now,
                    },
                    { onConflict: "token" }
                );

            if (error) {
                console.error("Error upserting user FCM token:", error);
                return NextResponse.json({ error: error.message }, { status: 500 });
            }
        } else {
            // Guest visitor: preserve existing user_id if token is already registered
            const { data: existing } = await supabaseAdmin
                .from("fcm_tokens")
                .select("token")
                .eq("token", token)
                .maybeSingle();

            if (existing) {
                const { error } = await supabaseAdmin
                    .from("fcm_tokens")
                    .update({ platform, last_active: now })
                    .eq("token", token);

                if (error) {
                    console.error("Error updating guest FCM token:", error);
                    return NextResponse.json({ error: error.message }, { status: 500 });
                }
            } else {
                const { error } = await supabaseAdmin
                    .from("fcm_tokens")
                    .insert({
                        token,
                        user_id: null,
                        platform,
                        last_active: now,
                    });

                if (error) {
                    console.error("Error inserting guest FCM token:", error);
                    return NextResponse.json({ error: error.message }, { status: 500 });
                }
            }
        }

        return NextResponse.json({ success: true, linkedUser: Boolean(userId) });
    } catch (error: any) {
        console.error("Error in register-token route:", error);
        return NextResponse.json({ error: error.message || "Internal server error" }, { status: 500 });
    }
}
