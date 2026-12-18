"use client"

import { useState, useEffect, useMemo } from "react"
import { toast } from "sonner"
import { compressImage } from "@/lib/image-utils"
import { TransactionsService, Transaction } from "@/services/transactions"
import { BankDepositsService, BankDeposit } from "@/services/bank-deposits"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Eye, Check, X, ImageIcon, Upload, ClipboardPaste, ArrowLeft, Copy, User, Landmark, CreditCard, Mail, Phone, Hash, Search, FileUp, Plus, AlertCircle, Trash2, MessageCircle, TrendingDown, Volume2, Calculator, FileText } from "lucide-react"
import { useRef } from "react"
import { supabase } from "@/lib/supabase"
import Link from "next/link"
import { formatCurrency } from "@/lib/rates-utils"
import { ManualTransactionDialog } from "@/components/admin/manual-transaction-dialog"
import { ManualDiscountDialog } from "@/components/admin/manual-discount-dialog"
import { QuoteCalculatorDialog } from "@/components/admin/quote-calculator-dialog"
import { AdjustmentsService, CashflowAdjustment } from "@/services/adjustments"
import { CURRENCY_LABELS } from "@/lib/constants"
import { VENEZUELA_BANKS } from "@/lib/account-parser"

type AdminTx = Transaction & { profiles: { email: string, full_name: string } }

export default function AdminTransactionsPage() {
    const [transactions, setTransactions] = useState<AdminTx[]>([])
    const [loading, setLoading] = useState(true)
    const [selectedTx, setSelectedTx] = useState<AdminTx | null>(null)
    const [completionFile, setCompletionFile] = useState<File | null>(null)
    const [isUploading, setIsUploading] = useState(false)
    const [potentialMatches, setPotentialMatches] = useState<BankDeposit[]>([])
    const [allDeposits, setAllDeposits] = useState<BankDeposit[]>([])
    const [isReconciliationOpen, setIsReconciliationOpen] = useState(false)
    const [searchTerm, setSearchTerm] = useState("")
    const [matching, setMatching] = useState(false)
    const today = new Date().toLocaleDateString('en-CA')
    const [filterDate, setFilterDate] = useState(today)
    const [filterStatus, setFilterStatus] = useState<Transaction['status'] | 'all'>('all')
    const [filterCurrency, setFilterCurrency] = useState<string>('all')
    const [isManualModalOpen, setIsManualModalOpen] = useState(false)
    const [isDiscountModalOpen, setIsDiscountModalOpen] = useState(false)
    const [isQuoteModalOpen, setIsQuoteModalOpen] = useState(false)
    const [adjustments, setAdjustments] = useState<CashflowAdjustment[]>([])
    const [preSelectedDepositId, setPreSelectedDepositId] = useState<string | null>(null)
    const [userRole, setUserRole] = useState<string | null>(null)
    const [vesCompletionOpen, setVesCompletionOpen] = useState(false)
    const [vesPaymentMethod, setVesPaymentMethod] = useState<'mismo_banco' | 'otros_bancos' | 'pago_movil'>('mismo_banco')
    const [showWhatsAppPrompt, setShowWhatsAppPrompt] = useState(false)
    const [pendingProofUrl, setPendingProofUrl] = useState<string | null>(null)
    const audioRef = useRef<HTMLAudioElement | null>(null)

    useEffect(() => {
        // Pre-load audio for better responsiveness and to bypass some browser restrictions
        audioRef.current = new Audio('https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3')
        audioRef.current.volume = 0.9
        audioRef.current.load()
    }, [])

    const playAlertSound = () => {
        if (!audioRef.current) return
        try {
            // Rewind to start if already playing
            audioRef.current.currentTime = 0
            const playPromise = audioRef.current.play()
            
            if (playPromise !== undefined) {
                playPromise.catch(error => {
                    console.warn("Audio playback was prevented by the browser. Interaction required.", error)
                })
            }
        } catch (e) {
            console.error("Error playing sound:", e)
        }
    }


    useEffect(() => {
        if (selectedTx && selectedTx.status === 'verifying') {
            BankDepositsService.findPotentialMatches(selectedTx.id!)
                .then(data => setPotentialMatches(data || []))
                .catch(err => console.error(err))
        } else {
            setPotentialMatches([])
        }
    }, [selectedTx])

    const openReconciliation = async () => {
        setIsReconciliationOpen(true)
        try {
            // Load all available deposits for manual search
            const deposits = await BankDepositsService.getAvailable()
            setAllDeposits(deposits || [])
        } catch (error) {
            console.error("Error loading deposits:", error)
        }
    }

    const handleMatch = async (depositId: string) => {
        if (!selectedTx) return
        if (!confirm("¿Confirmar conciliación con este depósito? Esto verificará la operación automáticamente.")) return

        setMatching(true)
        try {
            await BankDepositsService.match(depositId, selectedTx.id!)
            toast.success("Operación conciliada y verificada exitosamente.")
            setIsReconciliationOpen(false)
            setSelectedTx(null)
            loadTransactions()
        } catch (e: any) {
            console.error(e)
            toast.error(`Error al conciliar: ${e.message}`)
        } finally {
            setMatching(false)
        }
    }

    const handleVerifyWithoutDeposit = async () => {
        if (!selectedTx) return
        if (!confirm("¿Estás seguro de verificar sin respaldo bancario asociado?")) return

        await handleStatusUpdate(selectedTx.id!, 'verified')
        setIsReconciliationOpen(false)
    }

    const handleManualSoundTest = () => {
        playAlertSound()
        toast.success("Prueba de sonido enviada. Si no escuchaste nada, revisa el volumen o los permisos del navegador.")
    }

    useEffect(() => {
        loadTransactions(false)

        // Get user role for restricted actions
        supabase.auth.getUser().then(({ data: { user } }) => {
            if (user) {
                supabase.from('profiles').select('role').eq('id', user.id).single()
                    .then(({ data }) => setUserRole(data?.role || null))
            }
        })

        // Real-time subscriptions - with silent refreshes to avoid UI flicker
        const unsubTransactions = TransactionsService.subscribe((payload) => {
            console.log('Real-time Payload Received:', payload);
            
            // Check for INSERT event (handle potential case differences)
            const isInsert = payload.eventType?.toUpperCase() === 'INSERT' || payload.event?.toUpperCase() === 'INSERT';
            
            if (isInsert) {
                const newTx = payload.new;
                const destCurrency = (newTx?.currency_received || '').toUpperCase();
                const isCrossCurrency = ['PEN', 'USD', 'COP', 'CLP'].includes(destCurrency);

                console.log('New transaction detected, triggering alert...', isCrossCurrency ? `[DEST: ${destCurrency}]` : '');
                playAlertSound();
                
                const clientName = newTx.profiles?.full_name || 'Nuevo Cliente';

                if (isCrossCurrency) {
                    toast.error(`🚨 NUEVA OPERACIÓN HACIA ${destCurrency}`, {
                        description: `${newTx.amount_sent} ${newTx.currency_sent} → ${newTx.amount_received} ${destCurrency} (${clientName})`,
                        duration: 20000,
                        position: 'top-right',
                    });
                } else {
                    toast.info(`🔔 NUEVA OPERACIÓN: ${newTx.amount_sent} ${newTx.currency_sent}`, {
                        description: `De ${clientName}. Se ha cargado una nueva operación para revisar.`,
                        duration: 15000,
                        position: 'top-right',
                    });
                }
            }
            loadTransactions(true)
        })

        const unsubDeposits = BankDepositsService.subscribe(() => {
            loadTransactions(true)
        })

        return () => {
            unsubTransactions()
            unsubDeposits()
        }
    }, [filterDate])

    const loadTransactions = async (silent = false) => {
        if (!silent) setLoading(true)
        try {
            const currentFilters = filterDate ? { startDate: filterDate, endDate: filterDate } : undefined
            const [txData, depData, adjData] = await Promise.all([
                TransactionsService.getAll(currentFilters),
                BankDepositsService.getAll(currentFilters),
                AdjustmentsService.getAll(currentFilters)
            ])
            setTransactions(txData as AdminTx[])
            setAllDeposits(depData)
            setAdjustments(adjData)
        } catch (error) {
            console.error("Error loading data:", error)
        } finally {
            if (!silent) setLoading(false)
        }
    }

    useEffect(() => {
        const handleGlobalPaste = (e: ClipboardEvent) => {
            if (!selectedTx || selectedTx.status === 'completed') return

            const items = e.clipboardData?.items
            if (!items) return

            for (let i = 0; i < items.length; i++) {
                if (items[i].type.indexOf("image") !== -1) {
                    const blob = items[i].getAsFile()
                    if (blob) {
                        const file = new File([blob], `pasted_image_${Date.now()}.png`, { type: blob.type })
                        setCompletionFile(file)
                    }
                }
            }
        }

        window.addEventListener('paste', handleGlobalPaste)
        return () => window.removeEventListener('paste', handleGlobalPaste)
    }, [selectedTx])

    const handleStatusUpdate = async (id: string, status: Transaction['status'], completionProofUrl?: string, forceSkipConfirm?: boolean) => {
        if (status === 'completed' && !completionFile && !selectedTx?.completion_proof_url) {
            toast.warning("Por favor, carga o pega un comprobante para completar la operación.")
            return
        }

        // Intercept completion if it's a VES transaction and prompt for the payment method
        if (status === 'completed' && selectedTx?.currency_received === 'VES' && !vesCompletionOpen && !forceSkipConfirm) {
            setVesCompletionOpen(true)
            return
        }

        if (!forceSkipConfirm && !confirm(`¿Cambiar estado a ${status}?`)) return

        setIsUploading(true)
        // Yield to the browser so it can paint the disabled state before heavy async work,
        // which fixes the INP (Interaction to Next Paint) performance issue.
        await new Promise(resolve => setTimeout(resolve, 0))
        try {
            let proofUrl = selectedTx?.completion_proof_url

            if (completionFile) {
                const fileToUpload = await compressImage(completionFile)
                const fileExt = fileToUpload.name.split('.').pop() || 'png'
                const fileName = `settlements/${id}/${Math.random()}.${fileExt}`

                const { error: uploadError } = await supabase.storage
                    .from('payments')
                    .upload(fileName, fileToUpload)

                if (uploadError) throw uploadError

                const { data } = supabase.storage
                    .from('payments')
                    .getPublicUrl(fileName)

                proofUrl = data.publicUrl
            }

            await TransactionsService.updateStatus(id, status, proofUrl)

            // Post-completion logic for VES 0.3% fee
            if (status === 'completed' && selectedTx?.currency_received === 'VES' && (vesPaymentMethod === 'otros_bancos' || vesPaymentMethod === 'pago_movil')) {
                const feePercentage = 0.3;
                const totalAmount = selectedTx.amount_received;
                const feeAmount = (totalAmount * feePercentage) / 100;

                const { AdjustmentsService } = await import("@/services/adjustments")
                await AdjustmentsService.create({
                    amount: feeAmount,
                    currency: 'VES',
                    type: 'withdrawal',
                    description: `Comisión bancaria (${feePercentage}%) por ${vesPaymentMethod === 'pago_movil' ? 'Pago Móvil' : 'Otros Bancos'} - Transacción #${id.split('-')[0]}`
                })
            }

            setCompletionFile(null)
            setVesCompletionOpen(false)
            setVesPaymentMethod('mismo_banco')
            loadTransactions()
            // If completed with a proof, show WhatsApp prompt before closing
            if (status === 'completed' && (proofUrl || selectedTx?.completion_proof_url)) {
                setPendingProofUrl(proofUrl || selectedTx?.completion_proof_url || null)
                setShowWhatsAppPrompt(true)
            } else {
                setSelectedTx(null)
            }
        } catch (error) {
            console.error(error)
            toast.error("Error al actualizar estado")
        } finally {
            setIsUploading(false)
        }
    }

    const handleShareWhatsApp = (overrideProofUrl?: string) => {
        if (!selectedTx) return
        const appUrl = "https://venecambio.com"
        const beneficiary = selectedTx.beneficiary_data?.alias || selectedTx.beneficiary_data?.account_number || ''
        const proofUrl = overrideProofUrl ?? pendingProofUrl ?? selectedTx.completion_proof_url ?? ''

        const message = [
            `✅ *Operación Completada - VeneCambio*`,
            ``,
            `👤 *Cliente:* ${selectedTx.profiles?.full_name || 'Cliente'}`,
            `📤 *Enviaste:* ${formatCurrency(selectedTx.amount_sent, selectedTx.currency_sent)} ${selectedTx.currency_sent}`,
            `📥 *Recibiste:* ${formatCurrency(selectedTx.amount_received, selectedTx.currency_received)} ${selectedTx.currency_received}`,
            `💱 *Tasa:* ${selectedTx.exchange_rate}`,
            beneficiary ? `🏦 *Beneficiario:* ${beneficiary}` : '',
            ``,
            proofUrl ? `🧾 *Comprobante de pago:*\n${proofUrl}` : '',
            ``,
            `📲 *Consulta tu historial de operaciones en nuestra app:*`,
            `${appUrl}/dashboard/transactions`,
            ``,
            `_¡Gracias por confiar en VeneCambio!_ 🙌`,
        ].filter(line => line !== '').join('\n')

        const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(message)}`
        window.open(whatsappUrl, '_blank')
    }

    const handleShareNative = async (overrideProofUrl?: string) => {
        if (!selectedTx) return
        const proofUrl = overrideProofUrl ?? pendingProofUrl ?? selectedTx.completion_proof_url
        const beneficiary = selectedTx.beneficiary_data?.alias || selectedTx.beneficiary_data?.account_number || ''
        const appUrl = "https://venecambio.com"

        const messageText = [
            `✅ *Operación Completada - VeneCambio*`,
            ``,
            `👤 *Cliente:* ${selectedTx.profiles?.full_name || 'Cliente'}`,
            `📤 *Enviaste:* ${formatCurrency(selectedTx.amount_sent, selectedTx.currency_sent)} ${selectedTx.currency_sent}`,
            `📥 *Recibiste:* ${formatCurrency(selectedTx.amount_received, selectedTx.currency_received)} ${selectedTx.currency_received}`,
            `💱 *Tasa:* ${selectedTx.exchange_rate}`,
            beneficiary ? `🏦 *Beneficiario:* ${beneficiary}` : '',
            ``,
            `📲 *Consulta tu historial en:* ${appUrl}/dashboard/transactions`,
            ``,
            `_¡Gracias por confiar en VeneCambio!_`,
        ].filter(line => line !== '').join('\n')

        // Fallback if no image or no navigator.share
        if (!proofUrl || !navigator.share) {
            handleShareWhatsApp(overrideProofUrl)
            return
        }

        try {
            toast.promise(async () => {
                const response = await fetch(proofUrl)
                const blob = await response.blob()
                const file = new File([blob], `comprobante-${selectedTx.id?.split('-')[0]}.jpg`, { type: blob.type })

                if (navigator.canShare && navigator.canShare({ files: [file] })) {
                    await navigator.share({
                        files: [file],
                        title: 'Comprobante VeneCambio',
                        text: messageText,
                    })
                } else {
                    throw new Error("Su navegador no permite compartir archivos")
                }
            }, {
                loading: 'Preparando imagen para compartir...',
                success: 'Menú de compartir abierto',
                error: (err) => {
                    handleShareWhatsApp(overrideProofUrl)
                    return `Error: ${err.message || 'No se pudo compartir la imagen'}. Usando link de texto.`
                }
            })
        } catch (error) {
            handleShareWhatsApp(overrideProofUrl)
        }
    }

    const handleDelete = async (id: string) => {
        if (!confirm("¿Esta seguro de eliminar esta operacion?")) return

        setIsUploading(true)
        // Yield to the browser so it can paint the disabled state before the network call.
        await new Promise(resolve => setTimeout(resolve, 0))
        try {
            await TransactionsService.delete(id)
            toast.success("Operación eliminada exitosamente.")
            setSelectedTx(null)
            loadTransactions()
        } catch (error: any) {
            console.error(error)
            toast.error(`Error al eliminar: ${error.message}`)
        } finally {
            setIsUploading(false)
        }
    }


    const copyToClipboard = (text: string) => {
        if (!text) return
        navigator.clipboard.writeText(text)
        toast.success("¡Copiado al portapapeles!")
    }

    const StatusBadge = ({ status }: { status: Transaction['status'] }) => {
        const variants: Record<string, { className: string, label: string }> = {
            verifying: { className: "bg-yellow-100 text-yellow-800", label: "Verificando" },
            verified: { className: "bg-blue-100 text-blue-800", label: "Verificado" },
            completed: { className: "bg-green-100 text-green-800", label: "Completado" },
            rejected: { className: "bg-red-100 text-red-800", label: "Rechazado" },
        }
        const config = variants[status] || variants.verifying
        return (
            <span className={`px-2.5 py-0.5 rounded-full text-xs font-medium ${config.className}`}>
                {config.label}
            </span>
        )
    }

    // Optimization: Pre-calculate lookup maps for O(1) deposit matching
    const depositLookups = useMemo(() => {
        const byTxId = new Map<string, BankDeposit>()
        const byGroupId = new Map<string, BankDeposit>()
        
        // Map to quickly find group_id by tx_id
        const txToGroupMap = new Map<string, string>()
        transactions.forEach(t => {
            if (t.id && t.group_id) txToGroupMap.set(t.id, t.group_id)
        })

        allDeposits.forEach(d => {
            if (d.matched_transaction_id) {
                byTxId.set(d.matched_transaction_id, d)
                const groupId = txToGroupMap.get(d.matched_transaction_id)
                if (groupId) byGroupId.set(groupId, d)
            }
        })
        
        return { byTxId, byGroupId }
    }, [allDeposits, transactions])

    const filteredTransactionsData = useMemo(() => {
        return transactions.map(tx => ({
            ...tx,
            display_type: 'transaction' as const,
            deposit: depositLookups.byTxId.get(tx.id!) || (tx.group_id ? depositLookups.byGroupId.get(tx.group_id) : undefined)
        }))
    }, [transactions, depositLookups])

    const filteredAdjustmentsData = useMemo(() => {
        return adjustments
            .filter(adj => adj.type === 'withdrawal' && adj.description?.includes('[MOD_PANEL]'))
            .map(adj => ({
                ...adj,
                display_type: 'adjustment' as const,
                amount_sent: adj.amount,
                currency_sent: adj.currency,
                profiles: { full_name: 'DESCUENTO MANUAL' },
                status: 'completed',
                description: adj.description?.replace('[MOD_PANEL]', '').trim()
            }))
    }, [adjustments])

    // Calculate hidden automated fees for the total
    const hiddenAutomatedFeesSum = useMemo(() => {
        return adjustments
            .filter(adj => 
                adj.type === 'withdrawal' && 
                adj.description?.includes('Comisión bancaria') &&
                (!filterDate || (adj.created_at && new Date(adj.created_at).toLocaleDateString('en-CA') === filterDate)) &&
                (filterCurrency === 'all' || adj.currency === filterCurrency)
            )
            .reduce((sum, adj) => sum + Number(adj.amount), 0)
    }, [adjustments, filterDate, filterCurrency])

    const combinedItems = useMemo(() => {
        return [...filteredTransactionsData, ...filteredAdjustmentsData].filter((item: any) => {
            const matchesStatus = item.display_type === 'adjustment' ? (filterStatus === 'all' || filterStatus === 'completed') : (filterStatus === 'all' || item.status === filterStatus)
            const matchesCurrency = filterCurrency === 'all' || item.currency_sent === filterCurrency
            const itemDate = item.created_at ? new Date(item.created_at) : null;
            let matchesDate = true;
            if (filterDate && itemDate) {
                const localDateStr = new Date(itemDate.getTime() - (itemDate.getTimezoneOffset() * 60000)).toISOString().split('T')[0];
                matchesDate = localDateStr === filterDate;
            }

            const searchLower = searchTerm.toLowerCase()
            const matchesSearch = !searchTerm ||
                item.profiles?.full_name?.toLowerCase().includes(searchLower) ||
                item.amount_sent?.toString().includes(searchTerm) ||
                item.id?.toLowerCase().includes(searchLower) ||
                item.description?.toLowerCase().includes(searchLower) ||
                (item.display_type === 'transaction' && (
                    item.amount_received?.toString().includes(searchTerm) ||
                    item.currency_received?.toLowerCase().includes(searchLower) ||
                    item.deposit?.bank_name?.toLowerCase().includes(searchLower) ||
                    item.deposit?.reference_number?.toLowerCase().includes(searchLower) ||
                    item.deposit?.notes?.toLowerCase().includes(searchLower) ||
                    `${item.currency_sent} ${item.amount_sent}`.toLowerCase().includes(searchLower) ||
                    (!item.deposit && 'sin conciliar'.includes(searchLower))
                ))

            return matchesStatus && matchesDate && matchesSearch && matchesCurrency
        }).sort((a, b) => new Date(b.created_at!).getTime() - new Date(a.created_at!).getTime());
    }, [filteredTransactionsData, filteredAdjustmentsData, filterStatus, filterCurrency, filterDate, searchTerm])

    return (
        <div className="space-y-4 sm:space-y-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                    <Link href="/admin">
                        <Button variant="ghost" size="icon" className="shrink-0">
                            <ArrowLeft className="h-5 w-5" />
                        </Button>
                    </Link>
                    <div>
                        <h1 className="text-2xl sm:text-3xl font-bold">Panel de Operaciones</h1>
                        <div className="flex items-center gap-2">
                            <p className="text-muted-foreground text-sm">Gestiona las remesas entrantes y aprueba pagos.</p>
                            <Button 
                                variant="ghost" 
                                size="sm" 
                                className="h-6 px-2 text-[10px] text-primary hover:bg-primary/10 flex items-center gap-1 opacity-60 hover:opacity-100"
                                onClick={handleManualSoundTest}
                            >
                                <Volume2 className="w-3 h-3" /> Probar Sonido
                            </Button>
                        </div>
                    </div>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" className="text-xs text-primary border-primary/30 hover:bg-primary/5" onClick={() => setIsQuoteModalOpen(true)}>
                        <Calculator className="w-3.5 h-3.5 mr-1.5" /> Cotizar
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => loadTransactions()} className="text-xs">Actualizar Lista</Button>
                    <Button variant="outline" size="sm" className="text-xs text-destructive border-destructive/20 hover:bg-destructive/5" onClick={() => setIsDiscountModalOpen(true)}>
                        <TrendingDown className="w-3.5 h-3.5 mr-1.5" /> Descuento Manual
                    </Button>
                    <Button size="sm" className="text-xs bg-primary hover:bg-primary/90" onClick={() => setIsManualModalOpen(true)}>
                        <Plus className="w-3.5 h-3.5 mr-1.5" /> Nueva Operación (WhatsApp)
                    </Button>
                </div>
            </div>

            {/* Pending Deposits Alert */}
            {(() => {
                const pending = allDeposits.filter(d => d.status === 'available' || !d.matched_transaction_id);
                if (pending.length === 0) return null;

                return (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-center justify-between shadow-sm animate-in fade-in slide-in-from-top-2 duration-300">
                        <div className="flex items-center gap-3 text-amber-900">
                            <div className="bg-amber-100 p-2 rounded-full text-amber-600 shrink-0">
                                <AlertCircle className="w-5 h-5" />
                            </div>
                            <div>
                                <h4 className="font-bold text-sm">Depósitos pendientes por procesar</h4>
                                <p className="text-[11px] text-amber-700 leading-tight">
                                    Hay <b>{pending.length}</b> {pending.length === 1 ? 'entrada bancaria que no ha' : 'entradas bancarias que no han'} sido vinculadas a ninguna operación.
                                </p>
                            </div>
                        </div>
                        <div className="flex gap-2">
                            {pending.slice(0, 1).map(d => (
                                <Button
                                    key={d.id}
                                    variant="outline"
                                    size="sm"
                                    className="border-amber-300 bg-amber-100/50 hover:bg-amber-200 text-amber-800 text-[10px] h-8 font-bold"
                                    onClick={() => {
                                        setPreSelectedDepositId(d.id || null)
                                        setIsManualModalOpen(true)
                                    }}
                                >
                                    Procesar {formatCurrency(d.amount, d.currency)} {d.currency}
                                </Button>
                            ))}
                            {pending.length > 1 && (
                                <Link href="/admin/deposits">
                                    <Button variant="ghost" size="sm" className="text-amber-700 text-[10px] h-8">Ver todos</Button>
                                </Link>
                            )}
                        </div>
                    </div>
                );
            })()}

            <Card className="p-4 shadow-sm border-none ring-1 ring-black/5">
                <div className="grid grid-cols-1 md:grid-cols-4 lg:grid-cols-5 gap-4">
                    <div className="lg:col-span-2">
                        <label className="text-sm font-medium mb-1 block">Buscar</label>
                        <div className="relative">
                            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                            <Input
                                placeholder="Cliente, monto, ID..."
                                className="pl-8"
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                            />
                        </div>
                    </div>
                    <div>
                        <label className="text-sm font-medium mb-1 block">Moneda</label>
                        <select
                            className="w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm"
                            value={filterCurrency}
                            onChange={(e) => setFilterCurrency(e.target.value)}
                        >
                            <option value="all">Todas las monedas</option>
                            <option value="PEN">PEN (Soles)</option>
                            <option value="CLP">CLP (Pesos CLP)</option>
                            <option value="COP">COP (Pesos COP)</option>
                            <option value="USD">USD (Dólares)</option>
                            <option value="VES">VES (Bolívares)</option>
                        </select>
                    </div>
                    <div>
                        <label className="text-sm font-medium mb-1 block">Estado</label>
                        <select
                            className="w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm"
                            value={filterStatus}
                            onChange={(e) => setFilterStatus(e.target.value as any)}
                        >
                            <option value="all">Todos los estados</option>
                            <option value="verifying">Verificando</option>
                            <option value="verified">Verificado</option>
                            <option value="completed">Completado</option>
                            <option value="rejected">Rechazado</option>
                        </select>
                    </div>
                    <div>
                        <label className="text-sm font-medium mb-1 block">Fecha</label>
                        <Input
                            type="date"
                            value={filterDate}
                            onChange={(e) => setFilterDate(e.target.value)}
                        />
                    </div>
                </div>
                <div className="flex justify-end mt-4">
                    <Button variant="ghost" size="sm" onClick={() => { setFilterDate(''); setFilterStatus("all"); setFilterCurrency("all"); setSearchTerm("") }}>
                        Limpiar Filtros
                    </Button>
                </div>
            </Card>

            <Card>
                <CardContent className="p-0">
                    {/* ── DESKTOP TABLE ── */}
                    <div className="hidden sm:block overflow-x-auto">
                        <table className="w-full text-sm text-left">
                            <thead className="bg-muted/50 text-muted-foreground font-medium border-b">
                                <tr>
                                    <th className="p-4">Fecha</th>
                                    <th className="p-4">Usuario</th>
                                    <th className="p-4">Operación</th>
                                    <th className="p-4">Banco / Ref</th>
                                    <th className="p-4">Estado</th>
                                    <th className="p-4 text-right">Acciones</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y bg-background">
                                {loading ? (
                                    <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">Cargando datos...</td></tr>
                                ) : combinedItems.length === 0 ? (
                                    <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">No hay operaciones que coincidan con los filtros.</td></tr>
                                ) : combinedItems.map(item => {
                                    if (item.display_type === 'adjustment') {
                                            return (
                                                <tr key={item.id} className="hover:bg-red-50/40 transition-colors animate-in fade-in duration-300">
                                                    <td className="p-4 whitespace-nowrap">
                                                        {item.created_at ? new Date(item.created_at).toLocaleDateString() : ''}
                                                        <div className="text-[10px] text-muted-foreground">{item.created_at ? new Date(item.created_at).toLocaleTimeString() : ''}</div>
                                                    </td>
                                                    <td className="p-4">
                                                        <div className="font-black text-red-600 flex items-center gap-1.5 text-xs uppercase tracking-tight">
                                                            <TrendingDown className="w-3.5 h-3.5" /> {item.profiles?.full_name}
                                                        </div>
                                                        <div className="text-[10px] text-muted-foreground truncate max-w-[150px] italic">{item.description}</div>
                                                    </td>
                                                    <td className="p-4">
                                                        <div className="font-black text-red-500 text-base">
                                                            - {formatCurrency(item.amount_sent, item.currency_sent)} {item.currency_sent}
                                                        </div>
                                                        <div className="text-[10px] text-muted-foreground font-medium uppercase">Retiro / Ajuste</div>
                                                    </td>
                                                    <td className="p-4">
                                                        <div className="text-[10px] text-muted-foreground flex items-center gap-1">
                                                            <AlertCircle className="w-3 h-3" /> Control Interno
                                                        </div>
                                                    </td>
                                                    <td className="p-4">
                                                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-800 uppercase">
                                                            Debitado
                                                        </span>
                                                    </td>
                                                    <td className="p-4 text-right">
                                                        <Button variant="ghost" size="icon" onClick={() => {
                                                            if (confirm("¿Estás seguro de eliminar este descuento manual?")) {
                                                                AdjustmentsService.delete(item.id!).then(() => {
                                                                    toast.success("Descuento eliminado exitosamente");
                                                                    loadTransactions();
                                                                })
                                                            }
                                                        }} className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-red-50">
                                                            <Trash2 className="w-4 h-4" />
                                                        </Button>
                                                    </td>
                                                </tr>
                                            )
                                        }

                                        const tx = item
                                        const deposit = tx.deposit
                                        return (
                                            <tr key={tx.id} className="hover:bg-muted/30 transition-colors">
                                                <td className="p-4 whitespace-nowrap">
                                                    {tx.created_at ? new Date(tx.created_at).toLocaleDateString() : ''}
                                                    <div className="text-[10px] text-muted-foreground">{tx.created_at ? new Date(tx.created_at).toLocaleTimeString() : ''}</div>
                                                </td>
                                                <td className="p-4">
                                                    <div className="font-semibold text-foreground">{tx.profiles?.full_name || 'Sin nombre'}</div>
                                                    <div className="text-[10px] text-muted-foreground truncate max-w-[150px]">{tx.profiles?.email}</div>
                                                </td>
                                                <td className="p-4">
                                                    <div className="font-bold text-primary">
                                                        {formatCurrency(tx.amount_sent, tx.currency_sent)} {tx.currency_sent} → {formatCurrency(tx.amount_received, tx.currency_received)} {tx.currency_received}
                                                    </div>
                                                    <div className="text-[10px] text-muted-foreground">Tasa: {tx.exchange_rate}</div>
                                                </td>
                                                <td className="p-4">
                                                    {tx.beneficiary_data?.type === 'cash' ? (
                                                        <div className="flex items-center gap-1.5 text-[10px] font-bold text-amber-600 bg-amber-50 px-2 py-1 rounded-md border border-amber-100">
                                                            <Calculator className="w-3 h-3" /> Entrega Efectivo
                                                        </div>
                                                    ) : deposit ? (
                                                        <div className="space-y-0.5">
                                                            <div className="font-medium text-xs flex items-center gap-1.5">
                                                                <Landmark className="w-3 h-3 text-muted-foreground" />
                                                                {deposit.bank_name || 'Desconocido'}
                                                            </div>
                                                            <div className="text-[10px] flex items-center gap-1.5 text-muted-foreground text-ellipsis overflow-hidden max-w-[120px]">
                                                                <Hash className="w-3 h-3" />
                                                                {deposit.reference_number}
                                                            </div>
                                                            {deposit.notes && (
                                                                <div className="text-[10px] text-blue-600 font-medium truncate max-w-[120px]">
                                                                    {deposit.notes}
                                                                </div>
                                                            )}
                                                        </div>
                                                    ) : (
                                                        <span className="text-[10px] text-muted-foreground italic">Sin conciliar</span>
                                                    )}
                                                </td>
                                                <td className="p-4">
                                                    <StatusBadge status={tx.status} />
                                                </td>
                                                <td className="p-4 text-right">
                                                    <Button variant="ghost" size="sm" onClick={() => setSelectedTx(tx)} className="h-8">
                                                        <Eye className="w-4 h-4 mr-2" /> Revisar
                                                    </Button>
                                                </td>
                                            </tr>
                                        )
                                    })
                                }
                            </tbody>
                            <tfoot className="bg-muted/20 border-t">
                                <tr>
                                    <td colSpan={2} className="p-4 font-bold text-right text-muted-foreground">
                                        Total {filterCurrency !== 'all' ? CURRENCY_LABELS[filterCurrency] || filterCurrency : ''} filtrado:
                                    </td>
                                    <td className="p-4">
                                        <div className="font-black text-lg text-primary">
                                            {filterCurrency !== 'all'
                                                ? formatCurrency(combinedItems
                                                    .reduce((sum, item) => {
                                                        if (item.display_type === 'adjustment') {
                                                            return sum - Number(item.amount_sent)
                                                        }
                                                        return sum + Number(item.amount_sent)
                                                    }, 0) - hiddenAutomatedFeesSum,
                                                    filterCurrency
                                                ) + " " + filterCurrency
                                                : "---"
                                            }
                                        </div>
                                        {filterCurrency !== 'all' && hiddenAutomatedFeesSum > 0 && (
                                            <div className="text-[10px] text-muted-foreground font-normal mt-1 italic">
                                                (Incluye -{formatCurrency(hiddenAutomatedFeesSum, filterCurrency)} en comisiones bancarias ocultas)
                                            </div>
                                        )}
                                    </td>
                                    <td colSpan={3}>
                                        {filterCurrency === 'all' && <span className="text-[10px] text-muted-foreground italic">Filtra por moneda para ver el total</span>}
                                    </td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>

                    {/* ── MOBILE CARD LIST ── */}
                    <div className="block sm:hidden">
                        {loading ? (
                            <div className="p-8 text-center text-muted-foreground">Cargando datos...</div>
                        ) : combinedItems.length === 0 ? (
                            <div className="p-8 text-center text-muted-foreground">No hay operaciones que coincidan con los filtros.</div>
                        ) : (
                            <div className="divide-y">
                                {combinedItems.map(item => {
                                    if (item.display_type === 'adjustment') {
                                        return (
                                            <div key={item.id} className="p-4 bg-red-50/30 flex items-start justify-between gap-3 animate-in fade-in duration-300">
                                                <div className="flex-1 min-w-0">
                                                    <div className="flex items-center gap-1.5 mb-1">
                                                        <TrendingDown className="w-3.5 h-3.5 text-red-600 shrink-0" />
                                                        <span className="font-black text-red-600 text-xs uppercase tracking-tight truncate">{item.profiles?.full_name}</span>
                                                    </div>
                                                    <div className="font-black text-red-500 text-base">- {formatCurrency(item.amount_sent, item.currency_sent)} {item.currency_sent}</div>
                                                    <div className="text-[10px] text-muted-foreground italic truncate mt-0.5">{item.description}</div>
                                                    <div className="text-[10px] text-muted-foreground mt-1">{item.created_at ? new Date(item.created_at).toLocaleString() : ''}</div>
                                                </div>
                                                <div className="flex flex-col items-end gap-2 shrink-0">
                                                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-800 uppercase">Debitado</span>
                                                    <Button variant="ghost" size="icon" onClick={() => {
                                                        if (confirm("¿Estás seguro de eliminar este descuento manual?")) {
                                                            AdjustmentsService.delete(item.id!).then(() => {
                                                                toast.success("Descuento eliminado exitosamente");
                                                                loadTransactions();
                                                            })
                                                        }
                                                    }} className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-red-50">
                                                        <Trash2 className="w-4 h-4" />
                                                    </Button>
                                                </div>
                                            </div>
                                        )
                                    }

                                    const tx = item
                                    const deposit = tx.deposit
                                    return (
                                        <div key={tx.id} className="p-4 hover:bg-muted/20 transition-colors">
                                            <div className="flex items-start justify-between gap-3 mb-2">
                                                <div className="min-w-0">
                                                    <div className="font-semibold text-sm truncate">{tx.profiles?.full_name || 'Sin nombre'}</div>
                                                    <div className="text-[10px] text-muted-foreground truncate">{tx.profiles?.email}</div>
                                                </div>
                                                <div className="flex items-center gap-2 shrink-0">
                                                    <StatusBadge status={tx.status} />
                                                </div>
                                            </div>
                                            <div className="font-bold text-primary text-sm mb-1">
                                                {formatCurrency(tx.amount_sent, tx.currency_sent)} {tx.currency_sent} → {formatCurrency(tx.amount_received, tx.currency_received)} {tx.currency_received}
                                            </div>
                                            <div className="flex items-center justify-between mt-2">
                                                <div className="text-[10px] text-muted-foreground">
                                                    {tx.created_at ? new Date(tx.created_at).toLocaleString() : ''}
                                                    {deposit ? (
                                                        <span className="ml-2 font-medium text-foreground/70">{deposit.bank_name || 'Desconocido'}</span>
                                                    ) : tx.beneficiary_data?.type === 'cash' ? (
                                                        <span className="ml-2 font-bold text-amber-600">Efectivo</span>
                                                    ) : (
                                                        <span className="ml-2 italic">Sin conciliar</span>
                                                    )}
                                                </div>
                                                <Button variant="ghost" size="sm" onClick={() => setSelectedTx(tx)} className="h-8 text-xs">
                                                    <Eye className="w-3.5 h-3.5 mr-1.5" /> Revisar
                                                </Button>
                                            </div>
                                        </div>
                                    )
                                })}
                            </div>
                        )}
                        {/* Mobile totals footer */}
                        {!loading && combinedItems.length > 0 && filterCurrency !== 'all' && (
                            <div className="border-t bg-muted/20 p-4">
                                <div className="flex justify-between items-center">
                                    <span className="text-xs font-bold text-muted-foreground">Total {CURRENCY_LABELS[filterCurrency] || filterCurrency}:</span>
                                    <div className="font-black text-lg text-primary">
                                        {formatCurrency(combinedItems.reduce((sum, item) => {
                                            if (item.display_type === 'adjustment') return sum - Number(item.amount_sent)
                                            return sum + Number(item.amount_sent)
                                        }, 0) - hiddenAutomatedFeesSum, filterCurrency)} {filterCurrency}
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                </CardContent>
            </Card>

            {/* Admin Detail Modal Backdrop */}
            {selectedTx && (
                <div className="fixed inset-0 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4 z-50 animate-in fade-in duration-200" onClick={(e) => { if (e.target === e.currentTarget) setSelectedTx(null) }}>
                    <Card className="w-full max-w-4xl max-h-[92vh] sm:max-h-[90vh] overflow-hidden flex flex-col shadow-2xl rounded-t-2xl sm:rounded-2xl">
                        <CardHeader className="border-b bg-background p-4 sm:p-6">
                            <div className="flex justify-between items-start">
                                <div>
                                    <CardTitle className="text-lg sm:text-xl text-foreground">Operación #{selectedTx.id?.split('-')[0]}</CardTitle>
                                    <CardDescription>Revisión detallada y aprobación de fondos.</CardDescription>
                                </div>
                                <Button variant="ghost" size="icon" onClick={() => setSelectedTx(null)} className="rounded-full">
                                    <X className="w-5 h-5" />
                                </Button>
                            </div>
                        </CardHeader>
                        <CardContent className="p-0 overflow-y-auto">
                            <div className="p-4 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-6 sm:gap-8">
                                <div className="space-y-8">
                                    <div className="space-y-6">
                                        <div className="space-y-4">
                                            <div className="flex justify-between items-center border-b pb-1 mb-1">
                                                <h3 className="font-bold text-sm uppercase tracking-wider text-muted-foreground">Detalles de Operación</h3>
                                                <div className="flex items-center gap-2 text-sm font-bold text-primary">
                                                    <User className="w-4 h-4" />
                                                    {selectedTx.profiles?.full_name || 'Sin nombre'}
                                                </div>
                                            </div>
                                            <div className="space-y-3 bg-muted/30 p-4 rounded-lg">
                                                <div className="flex items-center gap-2">
                                                    <span className="font-medium text-muted-foreground">Ref:</span>
                                                    <span className="font-mono bg-muted px-2 py-0.5 rounded text-[10px] truncate max-w-[150px]">
                                                        {selectedTx.id}
                                                    </span>
                                                    {selectedTx.group_id && (
                                                        <Badge variant="secondary" className="bg-purple-100 text-purple-700 hover:bg-purple-100 text-[10px] py-0 px-1.5 h-4 border-purple-200">
                                                            Múltiple
                                                        </Badge>
                                                    )}
                                                </div>
                                                <div className="flex justify-between items-center text-sm">
                                                    <span className="text-muted-foreground">Monto enviado:</span>
                                                    <span className="font-bold text-lg">{formatCurrency(selectedTx.amount_sent, selectedTx.currency_sent)} {selectedTx.currency_sent}</span>
                                                </div>
                                                <div className="flex justify-between items-center text-sm">
                                                    <span className="text-muted-foreground">Monto a pagar:</span>
                                                    <span className="font-bold text-lg text-primary">{formatCurrency(selectedTx.amount_received, selectedTx.currency_received)} {selectedTx.currency_received}</span>
                                                </div>
                                                <div className="pt-2 border-t flex justify-between items-center text-xs">
                                                    <div className="flex items-center gap-2">
                                                        <span className="text-muted-foreground">TASA: {selectedTx.exchange_rate}</span>
                                                        {selectedTx.beneficiary_data?.type === 'cash' && (
                                                            <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200 text-[10px] h-5">
                                                                Efectivo
                                                            </Badge>
                                                        )}
                                                    </div>
                                                    <StatusBadge status={selectedTx.status} />
                                                </div>
                                            </div>
                                        </div>

                                        {selectedTx.beneficiary_data && (
                                            <div className="space-y-4">
                                                <div className="flex justify-between items-center border-b pb-1">
                                                    <h3 className="font-bold text-sm uppercase tracking-wider text-muted-foreground">Datos Beneficiario</h3>
                                                    {selectedTx.beneficiary_data && (
                                                        () => {
                                                            const bData = selectedTx.beneficiary_data;
                                                            const isVes = bData.country === 'VES' || bData.country === 'VENEZUELA';
                                                            const cleanAcc = (bData.account_number || "").replace(/\D/g, "");
                                                            const isPM = bData.details?.venezuela_type === 'Pago Móvil' || (isVes && cleanAcc.length === 11);
                                                            
                                                            if (isPM) {
                                                                return (
                                                                    <Button
                                                                        variant="outline"
                                                                        size="sm"
                                                                        className="h-7 text-[10px] font-bold text-primary border-primary/20 hover:bg-primary/5"
                                                                        onClick={() => {
                                                                            const bName = bData.bank_name?.toLowerCase() || "";
                                                                            const bankEntry = Object.entries(VENEZUELA_BANKS).find(([_, name]) => {
                                                                                const n = name.toLowerCase();
                                                                                return n === bName || n.includes(bName) || bName.includes(n);
                                                                            });
                                                                            const bankCode = bankEntry ? bankEntry[0] : "";
                                                                            const phone = bData.account_number || ""
                                                                            const id = (bData.details?.id_number || "").replace(/[^0-9]/g, "")
                                                                            const amountStr = Number(selectedTx.amount_received).toFixed(2).replace('.', ',');
                                                                            copyToClipboard(`${bankCode} ${phone} V${id} ${amountStr}`)
                                                                        }}
                                                                    >
                                                                        Copiar Pago Móvil
                                                                    </Button>
                                                                );
                                                            }

                                                            if (isVes && bData.type !== 'cash' && cleanAcc.length > 0) {
                                                                return (
                                                                    <Button
                                                                        variant="outline"
                                                                        size="sm"
                                                                        className="h-7 text-[10px] font-bold text-primary border-primary/20 hover:bg-primary/5"
                                                                        onClick={() => {
                                                                            const cleanId = (bData.details?.id_number || "").replace(/\D/g, "");
                                                                            const formattedId = cleanId.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
                                                                            const amountStr = formatCurrency(selectedTx.amount_received, selectedTx.currency_received);
                                                                            const lines = [cleanAcc, formattedId, amountStr].filter(Boolean);
                                                                            copyToClipboard(lines.join("\n"));
                                                                        }}
                                                                    >
                                                                        Copiar Transferencia
                                                                    </Button>
                                                                );
                                                            }

                                                            return null;
                                                        }
                                                    )()}
                                                </div>
                                                <div className="bg-muted/10 rounded-lg border p-4 space-y-4 shadow-sm">
                                                    <div className="flex items-center gap-2 mb-2 pb-2 border-b">
                                                        <div className="bg-primary/10 p-1.5 rounded-full text-primary">
                                                            <User className="w-4 h-4" />
                                                        </div>
                                                        <span className="font-bold text-base">{selectedTx.beneficiary_data.alias}</span>
                                                        <Button
                                                            variant="ghost"
                                                            size="icon"
                                                            className="h-6 w-6 text-muted-foreground ml-1"
                                                            onClick={() => copyToClipboard(selectedTx.beneficiary_data?.alias || '')}
                                                        >
                                                            <Copy className="w-3 h-3" />
                                                        </Button>
                                                        <div className="ml-auto text-xs bg-muted px-2 py-0.5 rounded text-muted-foreground uppercase">{selectedTx.beneficiary_data.country}</div>
                                                    </div>

                                                    <div className="grid grid-cols-1 gap-3 text-sm">
                                                        <div className="flex justify-between items-center group">
                                                            <span className="text-muted-foreground flex items-center gap-1.5 font-medium">
                                                                <Landmark className="w-3.5 h-3.5" /> Banco:
                                                            </span>
                                                            <div className="flex items-center gap-1">
                                                                <span className="font-bold">{selectedTx.beneficiary_data.bank_name}</span>
                                                                <Button
                                                                    variant="ghost"
                                                                    size="icon"
                                                                    className="h-6 w-6"
                                                                    onClick={() => copyToClipboard(selectedTx.beneficiary_data?.bank_name || '')}
                                                                >
                                                                    <Copy className="w-3 h-3" />
                                                                </Button>
                                                            </div>
                                                        </div>

                                                        <div className="flex justify-between items-center group">
                                                            <span className="text-muted-foreground flex items-center gap-1.5 font-medium">
                                                                <CreditCard className="w-3.5 h-3.5" /> Cuenta / Tel:
                                                            </span>
                                                            <div className="flex items-center gap-1">
                                                                <span className="font-black font-mono text-primary">{selectedTx.beneficiary_data.account_number}</span>
                                                                <Button
                                                                    variant="ghost"
                                                                    size="icon"
                                                                    className="h-6 w-6"
                                                                    onClick={() => copyToClipboard(selectedTx.beneficiary_data?.account_number || '')}
                                                                >
                                                                    <Copy className="w-3.5 h-3.5" />
                                                                </Button>
                                                            </div>
                                                        </div>

                                                        {/* Dynamic Details */}
                                                        {selectedTx.beneficiary_data.details?.rut && (
                                                            <div className="flex justify-between items-center group pt-2 border-t border-dashed">
                                                                <span className="text-muted-foreground font-medium">RUT:</span>
                                                                <div className="flex items-center gap-1">
                                                                    <span className="font-bold">{selectedTx.beneficiary_data.details.rut}</span>
                                                                    <Button
                                                                        variant="ghost"
                                                                        size="icon"
                                                                        className="h-6 w-6"
                                                                        onClick={() => copyToClipboard(selectedTx.beneficiary_data?.details?.rut || '')}
                                                                    >
                                                                        <Copy className="w-3 h-3" />
                                                                    </Button>
                                                                </div>
                                                            </div>
                                                        )}

                                                        {(selectedTx.beneficiary_data.details?.id_number) && (
                                                            <div className="flex justify-between items-center group pt-2 border-t border-dashed">
                                                                <span className="text-muted-foreground font-medium">Documento:</span>
                                                                <div className="flex items-center gap-1">
                                                                    <span className="font-bold">{selectedTx.beneficiary_data.details.id_number}</span>
                                                                    <Button
                                                                        variant="ghost"
                                                                        size="icon"
                                                                        className="h-6 w-6"
                                                                        onClick={() => copyToClipboard(selectedTx.beneficiary_data?.details?.id_number || '')}
                                                                    >
                                                                        <Copy className="w-3 h-3" />
                                                                    </Button>
                                                                </div>
                                                            </div>
                                                        )}

                                                        {selectedTx.beneficiary_data.details?.account_type && (
                                                            <div className="flex justify-between items-center bg-muted/30 px-2 py-1.5 rounded">
                                                                <span className="text-[10px] uppercase font-bold text-muted-foreground">Tipo de Cuenta</span>
                                                                <span className="text-xs font-black">{selectedTx.beneficiary_data.details.account_type}</span>
                                                            </div>
                                                        )}

                                                        {selectedTx.beneficiary_data.details?.email && (
                                                            <div className="flex justify-between items-center group pt-2 border-t border-dashed">
                                                                <span className="text-muted-foreground font-medium text-xs">Email:</span>
                                                                <div className="flex items-center gap-1">
                                                                    <span className="text-xs text-muted-foreground max-w-[150px] truncate">{selectedTx.beneficiary_data.details.email}</span>
                                                                    <Button
                                                                        variant="ghost"
                                                                        size="icon"
                                                                        className="h-6 w-6"
                                                                        onClick={() => copyToClipboard(selectedTx.beneficiary_data?.details?.email || '')}
                                                                    >
                                                                        <Copy className="w-3 h-3" />
                                                                    </Button>
                                                                </div>
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        )}

                                        <div className="space-y-4">
                                            <h3 className="font-bold text-sm uppercase tracking-wider text-muted-foreground border-b pb-1">Acciones Operador</h3>

                                            {/* Completion Proof Upload */}
                                            {selectedTx.status !== 'completed' && selectedTx.status !== 'rejected' && (
                                                <div className="bg-blue-50/50 p-3 rounded-lg border border-blue-100 flex items-center justify-between mb-2">
                                                    <div className="flex items-center gap-2">
                                                        <FileUp className="w-4 h-4 text-blue-600" />
                                                        <span className="text-xs font-medium text-blue-800">
                                                            {completionFile ? completionFile.name : "Subir comprobante de pago"}
                                                        </span>
                                                    </div>
                                                    <Button
                                                        variant="outline"
                                                        size="sm"
                                                        className="h-7 text-[10px]"
                                                        onClick={() => document.getElementById('admin-completion-upload')?.click()}
                                                    >
                                                        {completionFile ? "Cambiar" : "Seleccionar"}
                                                    </Button>
                                                    <input
                                                        type="file"
                                                        id="admin-completion-upload"
                                                        className="hidden"
                                                        onChange={(e) => {
                                                            const file = e.target.files?.[0]
                                                            if (file) setCompletionFile(file)
                                                        }}
                                                    />
                                                </div>
                                            )}

                                            <div className="grid grid-cols-2 gap-3">
                                                <Button className="bg-green-600 hover:bg-green-700 h-11" onClick={() => handleStatusUpdate(selectedTx.id!, 'completed')} disabled={selectedTx.status === 'completed' || isUploading}>
                                                    <Check className="w-4 h-4 mr-2" /> Completar
                                                </Button>
                                                <Button variant="destructive" className="h-11" onClick={() => handleStatusUpdate(selectedTx.id!, 'rejected')} disabled={selectedTx.status === 'rejected' || isUploading}>
                                                    <X className="w-4 h-4 mr-2" /> Rechazar
                                                </Button>
                                                <Button variant="outline" className="col-span-2 h-10" onClick={openReconciliation} disabled={selectedTx.status === 'rejected' || !!(selectedTx as any).deposit}>
                                                    Conciliar Depósito
                                                </Button>

                                                {userRole === 'admin' && (
                                                    <Button variant="ghost" className="col-span-2 h-10 text-destructive hover:text-destructive hover:bg-destructive/10" onClick={() => handleDelete(selectedTx.id!)} disabled={isUploading}>
                                                        <Trash2 className="w-4 h-4 mr-2" /> Eliminar Operación
                                                    </Button>
                                                )}
                                            </div>

                                            {selectedTx.status === 'completed' && selectedTx.completion_proof_url && (
                                                <div className="flex flex-col gap-3">
                                                    <div className="flex gap-2">
                                                        <Button
                                                            className="flex-1 bg-green-600 hover:bg-green-700 text-white font-bold"
                                                            onClick={() => handleShareNative()}
                                                        >
                                                            <MessageCircle className="w-4 h-4 mr-2" />
                                                            Compartir Imagen (WhatsApp)
                                                        </Button>
                                                        <Button
                                                            variant="outline"
                                                            className="text-green-700 border-green-200"
                                                            onClick={() => handleShareWhatsApp()}
                                                            title="Compartir solo link"
                                                        >
                                                            <Copy className="w-4 h-4" />
                                                        </Button>
                                                    </div>
                                                    <Button
                                                        variant="outline"
                                                        className="w-full text-red-600 border-red-100 hover:bg-red-50"
                                                        onClick={() => handleDelete(selectedTx.id!)}
                                                        disabled={isUploading}
                                                    >
                                                        <Trash2 className="w-4 h-4 mr-2" /> Eliminar Operación
                                                    </Button>
                                                </div>
                                            )}
                                        </div>

                                        {selectedTx.group_id && (
                                            <div className="space-y-3 pt-4 border-t mt-4">
                                                <h3 className="font-bold text-sm uppercase tracking-wider text-purple-700 flex items-center gap-2">
                                                    <Landmark className="w-4 h-4" /> Otros envíos en este depósito
                                                </h3>
                                                <div className="space-y-2">
                                                    {transactions
                                                        .filter(t => t.group_id === selectedTx.group_id && t.id !== selectedTx.id)
                                                        .map(t => (
                                                            <div key={t.id} className="flex items-center justify-between p-2 border rounded bg-purple-50/30 border-purple-100">
                                                                <div className="text-xs">
                                                                    <div className="font-bold">{t.beneficiary_data?.alias || 'S/N'}</div>
                                                                    <div className="text-muted-foreground">{t.amount_received} {t.currency_received}</div>
                                                                </div>
                                                                <StatusBadge status={t.status} />
                                                            </div>
                                                        ))
                                                    }
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                </div>

                                <div className="space-y-6">
                                    <div className="space-y-2">
                                        <h3 className="font-bold text-sm uppercase tracking-wider text-muted-foreground border-b pb-1">Comprobante Origen</h3>
                                        <div className="border rounded-xl aspect-[3/4] bg-black flex items-center justify-center overflow-hidden">
                                            {selectedTx.payment_proof_url ? (
                                                selectedTx.payment_proof_url.toLowerCase().endsWith('.pdf') ? (
                                                    <div className="flex flex-col items-center justify-center gap-4 h-full w-full bg-muted/10 p-6 text-center">
                                                        <FileText className="w-16 h-16 text-primary/30" />
                                                        <div className="space-y-1">
                                                            <p className="text-sm font-bold text-foreground">Comprobante PDF</p>
                                                            <p className="text-[10px] text-muted-foreground">Los archivos PDF no se pueden previsualizar directamente aquí.</p>
                                                        </div>
                                                        <Button variant="secondary" size="sm" className="h-8 text-[10px] font-bold" onClick={() => window.open(selectedTx.payment_proof_url, '_blank')}>
                                                            Ver Documento Completo
                                                        </Button>
                                                    </div>
                                                ) : (
                                                    <img src={selectedTx.payment_proof_url} alt="Comprobante" className="max-h-full max-w-full object-contain cursor-pointer" onClick={() => window.open(selectedTx.payment_proof_url, '_blank')} />
                                                )
                                            ) : (
                                                <span className="text-muted-foreground text-xs italic">Sin comprobante</span>
                                            )}
                                        </div>
                                    </div>
                                    {(selectedTx.completion_proof_url || completionFile) && (
                                        <div className="space-y-2">
                                            <h3 className="font-bold text-sm uppercase tracking-wider text-muted-foreground border-b pb-1">Liquidación</h3>
                                            <div className="border-2 border-green-200 rounded-xl aspect-[3/4] bg-white flex items-center justify-center overflow-hidden relative">
                                                {completionFile ? (
                                                    completionFile.type === 'application/pdf' ? (
                                                        <div className="flex flex-col items-center justify-center gap-2 h-full w-full bg-green-50/30 p-4 text-center">
                                                            <FileText className="w-12 h-12 text-green-600/30" />
                                                            <p className="text-[10px] font-bold text-green-800">PDF Preparado: {completionFile.name}</p>
                                                        </div>
                                                    ) : (
                                                        <img src={URL.createObjectURL(completionFile)} alt="Preview" className="max-h-full max-w-full object-contain" />
                                                    )
                                                ) : (
                                                    selectedTx.completion_proof_url?.toLowerCase().endsWith('.pdf') ? (
                                                        <div className="flex flex-col items-center justify-center gap-2 h-full w-full bg-green-50/30 p-4 text-center">
                                                            <FileText className="w-12 h-12 text-green-600/30" />
                                                            <Button variant="ghost" size="sm" className="h-8 text-[10px] font-bold text-green-700 hover:text-green-800 hover:bg-green-100" onClick={() => window.open(selectedTx.completion_proof_url, '_blank')}>
                                                                Ver Liquidación PDF
                                                            </Button>
                                                        </div>
                                                    ) : (
                                                        <img src={selectedTx.completion_proof_url} alt="Liquidado" className="max-h-full max-w-full object-contain" />
                                                    )
                                                )}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </CardContent>
                        {/* Mobile sticky close button */}
                        <div className="sm:hidden sticky bottom-0 bg-background border-t p-3 shrink-0">
                            <Button
                                variant="outline"
                                className="w-full h-11 font-bold text-sm"
                                onClick={() => setSelectedTx(null)}
                            >
                                <X className="w-4 h-4 mr-2" /> Cerrar
                            </Button>
                        </div>
                    </Card>
                </div>
            )}

            {/* WhatsApp Share Prompt - appears after completing a transaction */}
            {showWhatsAppPrompt && selectedTx && (
                <div 
                    className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm animate-in fade-in duration-200"
                    onClick={() => {
                        setShowWhatsAppPrompt(false)
                        setSelectedTx(null)
                        setPendingProofUrl(null)
                    }}
                >
                    <Card className="w-full max-w-sm shadow-2xl animate-in zoom-in-95 duration-200" onClick={(e) => e.stopPropagation()}>
                        <CardContent className="p-6 space-y-6">
                            <div className="flex flex-col items-center text-center space-y-2">
                                <div className="bg-green-100 p-3 rounded-full text-green-600">
                                    <Check className="w-8 h-8" />
                                </div>
                                <h3 className="text-xl font-bold">¡Operación Completada!</h3>
                                <p className="text-sm text-muted-foreground">La operación ha sido procesada exitosamente. ¿Deseas compartir el comprobante con el cliente ahora?</p>
                            </div>

                            <div className="space-y-3">
                                <Button
                                    className="w-full bg-green-600 hover:bg-green-700 text-white h-12 text-base font-bold shadow-lg shadow-green-200"
                                    onClick={() => {
                                        handleShareNative(pendingProofUrl!)
                                        setShowWhatsAppPrompt(false)
                                        setSelectedTx(null)
                                        setPendingProofUrl(null)
                                    }}
                                >
                                    <ImageIcon className="w-5 h-5 mr-2" />
                                    COMPARTIR COMPROBANTE (Imagen)
                                </Button>

                                <Button
                                    variant="outline"
                                    className="w-full h-11 text-green-700 border-green-200 hover:bg-green-50"
                                    onClick={() => {
                                        handleShareWhatsApp(pendingProofUrl!)
                                        setShowWhatsAppPrompt(false)
                                        setSelectedTx(null)
                                        setPendingProofUrl(null)
                                    }}
                                >
                                    <MessageCircle className="w-4 h-4 mr-2" />
                                    Enviar solo link de texto
                                </Button>

                                <Button
                                    variant="ghost"
                                    className="w-full h-10 text-muted-foreground"
                                    onClick={() => {
                                        setShowWhatsAppPrompt(false)
                                        setSelectedTx(null)
                                        setPendingProofUrl(null)
                                    }}
                                >
                                    Cerrar sin compartir
                                </Button>
                            </div>
                        </CardContent>
                    </Card>
                </div>
            )}

            {isReconciliationOpen && selectedTx && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
                        <Card className="w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl animate-in fade-in zoom-in duration-200">
                            <CardHeader className="border-b pb-3 sticky top-0 bg-card z-10 transition-colors">
                                <div className="flex justify-between items-center">
                                    <CardTitle>Conciliar Transacción</CardTitle>
                                    <Button variant="ghost" size="icon" onClick={() => setIsReconciliationOpen(false)}>
                                        <X className="w-4 h-4" />
                                    </Button>
                                </div>
                                <CardDescription>
                                    Asocia un depósito bancario a esta operación de <b>{formatCurrency(selectedTx.amount_sent, selectedTx.currency_sent)} {selectedTx.currency_sent}</b>.
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="pt-4 space-y-6">
                                {/* Potential Matches */}
                                {potentialMatches.length > 0 && (
                                    <div className="space-y-3">
                                        <h4 className="flex items-center gap-2 font-bold text-sm text-green-700 uppercase">
                                            <Check className="w-4 h-4" /> Coincidencias Exactas
                                        </h4>
                                        <div className="space-y-2">
                                            {potentialMatches.map(match => (
                                                <div key={match.id} className="bg-green-50 border border-green-200 p-3 rounded-lg flex justify-between items-center shadow-sm">
                                                    <div>
                                                        <div className="font-bold text-green-900">{formatCurrency(match.amount, match.currency)} {match.currency}</div>
                                                        <div className="text-xs text-green-700">Ref: {match.reference_number} • {match.bank_name || 'Banco desconocido'}</div>
                                                        <div className="text-[10px] text-green-600">Fecha: {new Date(match.created_at || '').toLocaleDateString()}</div>
                                                    </div>
                                                    <Button
                                                        size="sm"
                                                        className="bg-green-600 hover:bg-green-700"
                                                        onClick={() => handleMatch(match.id!)}
                                                        disabled={matching}
                                                    >
                                                        Conciliar
                                                    </Button>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                {/* All Deposits Search */}
                                <div className="space-y-3 pt-2 border-t">
                                    <h4 className="font-bold text-sm text-muted-foreground uppercase">Buscar en Todos los Depósitos</h4>
                                    <div className="relative">
                                        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                                        <Input
                                            placeholder="Buscar por referencia, monto o banco..."
                                            className="pl-9"
                                            value={searchTerm}
                                            onChange={(e) => setSearchTerm(e.target.value)}
                                        />
                                    </div>

                                    <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                                        {allDeposits
                                            .filter(d =>
                                                !potentialMatches.some(p => p.id === d.id) && // Exclude already shown matches
                                                (d.reference_number.includes(searchTerm) ||
                                                    d.amount.toString().includes(searchTerm) ||
                                                    (d.bank_name && d.bank_name.toLowerCase().includes(searchTerm.toLowerCase()))
                                                )
                                            )
                                            .map(deposit => (
                                                <div key={deposit.id} className="bg-muted/20 border p-3 rounded flex justify-between items-center text-sm hover:bg-muted/40 transition-colors">
                                                    <div>
                                                        <div className="font-medium">{formatCurrency(deposit.amount, deposit.currency)} {deposit.currency}</div>
                                                        <div className="text-xs text-muted-foreground">Ref: {deposit.reference_number} • {deposit.bank_name || '-'}</div>
                                                    </div>
                                                    <Button
                                                        size="sm"
                                                        variant="secondary"
                                                        onClick={() => handleMatch(deposit.id!)}
                                                        disabled={matching}
                                                    >
                                                        Seleccionar
                                                    </Button>
                                                </div>
                                            ))}
                                        {allDeposits.length === 0 && <div className="text-center py-4 text-sm text-muted-foreground">No depósitos disponibles para buscar.</div>}
                                        {allDeposits.length > 0 && allDeposits.filter(d => !potentialMatches.some(p => p.id === d.id) && (d.reference_number.includes(searchTerm) || d.amount.toString().includes(searchTerm) || (d.bank_name && d.bank_name.toLowerCase().includes(searchTerm.toLowerCase())))).length === 0 && <div className="text-center py-4 text-sm text-muted-foreground">No coinciden resultados con la búsqueda.</div>}
                                    </div>
                                </div>

                                <div className="pt-4 border-t flex justify-between items-center bg-gray-50/50 p-2 rounded -mx-2 -mb-2 mt-2">
                                    <span className="text-xs text-muted-foreground">¿No encuentras el depósito?</span>
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        className="text-red-600 hover:text-red-700 hover:bg-red-50 text-xs"
                                        onClick={handleVerifyWithoutDeposit}
                                    >
                                        Verificar sin respaldo bancario (Manual)
                                    </Button>
                                </div>
                            </CardContent>
                        </Card>
                    </div>
                )
            }

            {
                vesCompletionOpen && selectedTx && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
                        <Card className="w-full max-w-md shadow-2xl animate-in fade-in zoom-in duration-200">
                            <CardHeader className="border-b pb-4">
                                <div className="flex justify-between items-center mb-1">
                                    <CardTitle>Método de Pago VES</CardTitle>
                                    <Button variant="ghost" size="icon" onClick={() => setVesCompletionOpen(false)}>
                                        <X className="w-4 h-4" />
                                    </Button>
                                </div>
                                <CardDescription>
                                    Por favor selecciona el método utilizado para liquidar esta transferencia por {formatCurrency(selectedTx.amount_received, 'VES')} VES.
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="pt-6 space-y-4">
                                <div className="space-y-4">
                                    <label className="flex items-center gap-3 p-3 border rounded-lg cursor-pointer hover:bg-muted/50 transition-colors">
                                        <input
                                            type="radio"
                                            name="vesPaymentMethod"
                                            value="mismo_banco"
                                            checked={vesPaymentMethod === 'mismo_banco'}
                                            onChange={(e) => setVesPaymentMethod(e.target.value as any)}
                                            className="w-4 h-4 text-primary"
                                        />
                                        <div>
                                            <div className="font-semibold text-sm">Mismo Banco</div>
                                            <div className="text-xs text-green-600">Sin comisión operativa</div>
                                        </div>
                                    </label>

                                    <label className="flex items-center gap-3 p-3 border rounded-lg cursor-pointer hover:bg-muted/50 transition-colors">
                                        <input
                                            type="radio"
                                            name="vesPaymentMethod"
                                            value="otros_bancos"
                                            checked={vesPaymentMethod === 'otros_bancos'}
                                            onChange={(e) => setVesPaymentMethod(e.target.value as any)}
                                            className="w-4 h-4 text-primary"
                                        />
                                        <div>
                                            <div className="font-semibold text-sm">Otros Bancos</div>
                                            <div className="text-xs text-destructive">Comisión bancaria del 0.3% (-{formatCurrency(selectedTx.amount_received * 0.003, 'VES')} VES)</div>
                                        </div>
                                    </label>

                                    <label className="flex items-center gap-3 p-3 border rounded-lg cursor-pointer hover:bg-muted/50 transition-colors">
                                        <input
                                            type="radio"
                                            name="vesPaymentMethod"
                                            value="pago_movil"
                                            checked={vesPaymentMethod === 'pago_movil'}
                                            onChange={(e) => setVesPaymentMethod(e.target.value as any)}
                                            className="w-4 h-4 text-primary"
                                        />
                                        <div>
                                            <div className="font-semibold text-sm">Pago Móvil</div>
                                            <div className="text-xs text-destructive">Comisión bancaria del 0.3% (-{formatCurrency(selectedTx.amount_received * 0.003, 'VES')} VES)</div>
                                        </div>
                                    </label>
                                </div>

                                <div className="pt-4 flex gap-3 w-full">
                                    <Button variant="outline" className="flex-1" onClick={() => setVesCompletionOpen(false)}>
                                        Cancelar
                                    </Button>
                                    <Button
                                        className="flex-1 bg-green-600 hover:bg-green-700 text-white"
                                        onClick={() => handleStatusUpdate(selectedTx.id!, 'completed', undefined, true)}
                                        disabled={isUploading}
                                    >
                                        {isUploading ? "Procesando..." : "Confirmar Completado"}
                                    </Button>
                                </div>
                            </CardContent>
                        </Card>
                    </div>
                )
            }

            <ManualDiscountDialog
                isOpen={isDiscountModalOpen}
                onClose={() => setIsDiscountModalOpen(false)}
                onSuccess={() => loadTransactions()}
            />

            <ManualTransactionDialog
                isOpen={isManualModalOpen}
                onClose={() => { setIsManualModalOpen(false); setPreSelectedDepositId(null); }}
                onSuccess={() => loadTransactions()}
                initialDepositId={preSelectedDepositId}
            />

            <QuoteCalculatorDialog
                isOpen={isQuoteModalOpen}
                onClose={() => setIsQuoteModalOpen(false)}
            />
        </div>
    )
}
