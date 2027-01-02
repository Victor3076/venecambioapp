"use client"

import { useState, useEffect, useMemo } from "react"
import { BankDepositsService, BankDeposit } from "@/services/bank-deposits"
import { toast } from "sonner"
import { TransactionsService, Transaction } from "@/services/transactions"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"

import { Plus, Search, RefreshCw, ArrowLeft, Check, X, Pencil, Trash2, Database } from "lucide-react"
import Link from "next/link"
import { CURRENCY_LABELS, SUPPORTED_REGIONS } from "@/lib/constants"
import { formatCurrency } from "@/lib/rates-utils"
import { ManualTransactionDialog } from "@/components/admin/manual-transaction-dialog"
import { supabase } from "@/lib/supabase"

export default function BankDepositsPage() {
    const [deposits, setDeposits] = useState<BankDeposit[]>([])
    const [loading, setLoading] = useState(true)
    const [creating, setCreating] = useState(false)
    const today = new Date().toLocaleDateString('en-CA')
    const [filterDate, setFilterDate] = useState(today)

    // Form State
    const [amount, setAmount] = useState("")
    const [currency, setCurrency] = useState("VES")
    const [reference, setReference] = useState("")
    const [bankName, setBankName] = useState("")
    const [notes, setNotes] = useState("")
    const [editingId, setEditingId] = useState<string | null>(null)
    const [filterCurrencyList, setFilterCurrencyList] = useState<string>('all')

    // Reconciliation State
    const [selectedDeposit, setSelectedDeposit] = useState<BankDeposit | null>(null)
    const [pendingTransactions, setPendingTransactions] = useState<(Transaction & { profiles: { email: string, full_name: string } })[]>([])
    const [matching, setMatching] = useState(false)
    const [txSearchTerm, setTxSearchTerm] = useState("")
    const [isManualDialogOpen, setIsManualDialogOpen] = useState(false)

    // Admin DB Maintenance State
    const [userRole, setUserRole] = useState<string | null>(null)
    const [isMaintenanceOpen, setIsMaintenanceOpen] = useState(false)

    const nextEgliNumber = useMemo(() => {
        let max = 0;
        deposits.forEach(d => {
            if (d.currency === 'CLP' && d.reference_number.toLowerCase().includes('egli')) {
                const match = d.reference_number.toLowerCase().match(/egli\s*(\d+)/);
                if (match) {
                    const num = parseInt(match[1]);
                    if (num > max) max = num;
                } else if (d.reference_number.toLowerCase().trim() === 'egli') {
                    if (1 > max) max = 1;
                }
            }
        });
        return max + 1;
    }, [deposits]);

    const loadDeposits = async () => {
        setLoading(true)
        try {
            const filters = filterDate ? { startDate: filterDate, endDate: filterDate } : undefined
            const data = await BankDepositsService.getAll(filters)
            setDeposits(data || [])
        } catch (error) {
            console.error("Error loading deposits:", error)
        } finally {
            setLoading(false)
        }
    }

    useEffect(() => {
        loadDeposits()
    }, [filterDate])

    useEffect(() => {
        supabase.auth.getUser().then(({ data: { user } }) => {
            if (user) {
                supabase.from('profiles').select('role').eq('id', user.id).single()
                    .then(({ data }) => setUserRole(data?.role || null))
            }
        })
    }, [])

    const handleCreateOrUpdate = async (e: React.FormEvent) => {
        e.preventDefault()
        setCreating(true)
        try {
            const depositData = {
                amount: parseFloat(amount),
                currency,
                reference_number: reference,
                bank_name: bankName,
                notes: notes
            }

            if (editingId) {
                await BankDepositsService.update(editingId, depositData)
                toast.success("Depósito actualizado exitosamente.")
            } else {
                await BankDepositsService.create(depositData)
                toast.success("Depósito registrado exitosamente.")
            }

            // Reset form
            setAmount("")
            setReference("")
            setBankName("")
            setNotes("")
            setEditingId(null)
            loadDeposits()
        } catch (error: any) {
            console.error("Error saving deposit:", error)
            toast.error(`Error al guardar depósito: ${error.message || "Error desconocido"}`)
        } finally {
            setCreating(false)
        }
    }

    const startEdit = (deposit: BankDeposit) => {
        setAmount(deposit.amount.toString())
        setCurrency(deposit.currency)
        setReference(deposit.reference_number)
        setBankName(deposit.bank_name || "")
        setNotes(deposit.notes || "")
        setEditingId(deposit.id!)
        window.scrollTo({ top: 0, behavior: 'smooth' })
    }

    const cancelEdit = () => {
        setAmount("")
        setReference("")
        setBankName("")
        setNotes("")
        setEditingId(null)
    }

    const handleDelete = async (id: string) => {
        if (!confirm("¿Está seguro de que desea eliminar este depósito? Esta acción no se puede deshacer.")) return

        try {
            await BankDepositsService.delete(id)
            toast.success("Depósito eliminado exitosamente.")
            loadDeposits()
        } catch (error: any) {
            console.error("Error deleting deposit:", error)
            toast.error(`Error al eliminar depósito: ${error.message}`)
        }
    }

    const openReconciliation = async (deposit: BankDeposit) => {
        setSelectedDeposit(deposit)
        setMatching(false)
        setTxSearchTerm("")
        try {
            const txs = await TransactionsService.getVerifying()
            setPendingTransactions(txs || [])
        } catch (error) {
            console.error("Error loading pending transactions:", error)
            toast.error("Error al cargar transacciones pendientes.")
        }
    }

    const handleMatch = async (transactionId: string) => {
        if (!selectedDeposit) return
        if (!confirm("¿Vincular este depósito a la operación seleccionada?")) return

        setMatching(true)
        try {
            await BankDepositsService.match(selectedDeposit.id!, transactionId)
            toast.success("Depósito conciliado exitosamente.")
            setSelectedDeposit(null)
            loadDeposits()
        } catch (error: any) {
            console.error("Error matching:", error)
            toast.error(`Error al conciliar: ${error.message}`)
        } finally {
            setMatching(false)
        }
    }

    return (
        <div className="space-y-4 sm:space-y-6 container py-6 sm:py-10">
            <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                    <Link href="/admin">
                        <Button variant="ghost" size="icon" className="shrink-0">
                            <ArrowLeft className="h-5 w-5" />
                        </Button>
                    </Link>
                    <div>
                        <h1 className="text-2xl sm:text-3xl font-bold">Depósitos Bancarios</h1>
                        <p className="text-muted-foreground text-sm">Registro manual de ingresos para conciliación.</p>
                    </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                    {userRole === 'admin' && (
                        <Button
                            onClick={() => setIsMaintenanceOpen(true)}
                            variant="outline"
                            size="sm"
                            className="gap-1.5 border-amber-300 text-amber-700 hover:bg-amber-50 hover:text-amber-800"
                        >
                            <Database className="h-4 w-4" />
                            <span className="hidden sm:inline">Mantenimiento BD</span>
                        </Button>
                    )}
                    <Button onClick={loadDeposits} variant="outline" size="icon" className="shrink-0">
                        <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                    </Button>
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6">
                {/* Form Section */}
                <Card className="md:col-span-1 h-fit">
                    <CardHeader>
                        <CardTitle>{editingId ? "Editar Depósito" : "Nuevo Depósito"}</CardTitle>
                        <CardDescription>
                            {editingId ? "Modifica los datos del depósito seleccionado." : "Registra un ingreso bancario."}
                        </CardDescription>
                    </CardHeader>
                    <CardContent>
                        <form onSubmit={handleCreateOrUpdate} className="space-y-4">
                            <div className="space-y-2">
                                <label className="text-sm font-medium">Moneda</label>
                                <select
                                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                                    value={currency}
                                    onChange={e => setCurrency(e.target.value)}
                                >
                                    <option value="VES">Bolívares (VES)</option>
                                    <option value="USD">Dólares (USD)</option>
                                    <option value="PEN">Soles (PEN)</option>
                                    <option value="COP">Pesos (COP)</option>
                                    <option value="CLP">Pesos (CLP)</option>
                                </select>
                            </div>

                            <div className="space-y-2">
                                <label className="text-sm font-medium">Monto</label>
                                <Input
                                    type="number"
                                    step="0.01"
                                    placeholder="0.00"
                                    value={amount}
                                    onChange={e => setAmount(e.target.value)}
                                    required
                                />
                            </div>

                            <div className="space-y-2">
                                <label className="text-sm font-medium">Referencia</label>
                                <Input
                                    placeholder="Ej. 12345678"
                                    value={reference}
                                    onChange={e => {
                                        let val = e.target.value
                                        if (currency === 'USD') {
                                            if (val.toLowerCase() === 'z') val = 'Zelle '
                                        } else if (currency === 'COP') {
                                            if (val.toLowerCase() === 'a') val = 'Alonso '
                                            if (val.toLowerCase() === 't') val = 'Transf de '
                                        } else if (currency === 'CLP') {
                                            const words = val.split(' ')
                                            const lastWord = words[words.length - 1].toLowerCase()
                                            let replacement = null
                                            if (lastWord === 'cy') replacement = 'cyber'
                                            if (lastWord === 'ca') replacement = 'caja'
                                            if (lastWord === 'tr') replacement = 'transf'
                                            if (lastWord === 'co') replacement = 'corriente'
                                            if (lastWord === 'sa') replacement = 'santander'
                                            if (lastWord === 'ch') replacement = 'chile'
                                            if (lastWord === 'e') replacement = `egli ${nextEgliNumber}`
                                            
                                            if (replacement) {
                                                words[words.length - 1] = replacement
                                                val = words.join(' ') + ' '
                                            }
                                        }
                                        setReference(val)
                                    }}
                                    required
                                />
                                {currency === 'CLP' && (
                                    <div className="flex flex-wrap gap-1.5 pt-1">
                                        {['cyber transf', 'cyber caja', 'corriente', 'santander', 'chile', `egli ${nextEgliNumber}`].map(word => (
                                            <span 
                                                key={word} 
                                                className="px-2 py-0.5 bg-muted text-muted-foreground text-[10px] rounded-full cursor-pointer hover:bg-primary/10 hover:text-primary transition-colors border"
                                                onClick={() => setReference(prev => (prev + " " + word).trim() + " ")}
                                            >
                                                {word}
                                            </span>
                                        ))}
                                    </div>
                                )}
                            </div>

                            <div className="space-y-2">
                                <label className="text-sm font-medium">Banco (Opcional)</label>
                                <Input
                                    placeholder="Ej. Banesco"
                                    value={bankName}
                                    onChange={e => setBankName(e.target.value)}
                                />
                            </div>

                            <div className="space-y-2">
                                <label className="text-sm font-medium">Comentario (Opcional)</label>
                                <Input
                                    placeholder="Ej. Pago de fulano..."
                                    value={notes}
                                    onChange={e => setNotes(e.target.value)}
                                />
                            </div>

                            <div className="flex gap-2 pt-2">
                                <Button type="submit" className="flex-1" disabled={creating}>
                                    {creating ? "Guardando..." : editingId ? "Actualizar" : "Registrar"}
                                    {editingId ? <Check className="ml-2 w-4 h-4" /> : <Plus className="ml-2 w-4 h-4" />}
                                </Button>
                                {editingId && (
                                    <Button type="button" variant="outline" onClick={cancelEdit} disabled={creating}>
                                        Cancelar
                                    </Button>
                                )}
                            </div>
                        </form>
                    </CardContent>
                </Card>

                {/* List Section */}
                <Card className="md:col-span-2">
                    <CardHeader>
                        <div className="flex flex-col gap-3 sm:flex-row sm:justify-between sm:items-center">
                            <div>
                                <CardTitle>Depósitos Recientes</CardTitle>
                                <CardDescription>Historial de ingresos registrados.</CardDescription>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-medium text-muted-foreground whitespace-nowrap">Fecha:</span>
                                    <input
                                        type="date"
                                        className="h-8 rounded-md border border-input bg-background px-2 py-1 text-xs"
                                        value={filterDate}
                                        onChange={e => setFilterDate(e.target.value)}
                                    />
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-medium text-muted-foreground whitespace-nowrap">Moneda:</span>
                                    <select
                                        className="h-8 rounded-md border border-input bg-background px-2 py-1 text-xs"
                                        value={filterCurrencyList}
                                        onChange={e => setFilterCurrencyList(e.target.value)}
                                    >
                                        <option value="all">Todas</option>
                                        <option value="VES">Bolívares (VES)</option>
                                        <option value="USD">Dólares (USD)</option>
                                        <option value="PEN">Soles (PEN)</option>
                                        <option value="COP">Pesos (COP)</option>
                                        <option value="CLP">Pesos (CLP)</option>
                                    </select>
                                </div>
                            </div>
                        </div>
                    </CardHeader>
                    <CardContent>
                        <div className="rounded-md border">
                            {/* Desktop header */}
                            <div className="hidden sm:grid grid-cols-5 p-4 bg-muted/50 font-medium text-sm">
                                <div>Fecha</div>
                                <div>Referencia</div>
                                <div>Banco</div>
                                <div>Monto</div>
                                <div>Estado</div>
                            </div>
                            {(() => {
                                const filtered = deposits.filter(d => filterCurrencyList === 'all' || d.currency === filterCurrencyList);
                                if (filtered.length === 0) {
                                    return (
                                        <div className="p-8 text-center text-muted-foreground">
                                            No hay depósitos {filterCurrencyList !== 'all' ? `en ${filterCurrencyList}` : ''} registrados.
                                        </div>
                                    )
                                }
                                return (
                                    <div className="divide-y">
                                        {filtered.map(deposit => (
                                            <div key={deposit.id}>
                                                {/* Desktop row */}
                                                <div className="hidden sm:grid grid-cols-5 p-4 text-sm items-center hover:bg-muted/10">
                                                    <div className="text-muted-foreground text-xs">
                                                        {new Date(deposit.created_at || "").toLocaleDateString()}
                                                    </div>
                                                    <div className="font-mono">{deposit.reference_number}</div>
                                                    <div className="truncate pr-2">
                                                        <div className="font-medium">
                                                            {deposit.bank_name || "-"}
                                                            {deposit.notes && <span className="ml-2 text-[10px] text-muted-foreground italic">/ {deposit.notes}</span>}
                                                        </div>
                                                    </div>
                                                    <div className="font-bold">
                                                        {formatCurrency(deposit.amount, deposit.currency)} {deposit.currency}
                                                    </div>
                                                    <div className="flex items-center gap-2">
                                                        <span className={`px-2 py-1 rounded-full text-xs font-bold ${deposit.status === 'matched' ? 'bg-green-100 text-green-700' : 'bg-blue-100 text-blue-700'}`}>
                                                            {deposit.status === 'matched' ? 'Conciliado' : 'Disponible'}
                                                        </span>
                                                        {deposit.status !== 'matched' && (
                                                            <div className="flex items-center gap-1">
                                                                <Button variant="outline" size="sm" className="h-7 text-[10px]" onClick={() => openReconciliation(deposit)}>Conciliar</Button>
                                                                <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-primary" onClick={() => startEdit(deposit)}><Pencil className="h-3.5 w-3.5" /></Button>
                                                                <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-destructive" onClick={() => handleDelete(deposit.id!)}><Trash2 className="h-3.5 w-3.5" /></Button>
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                                {/* Mobile card */}
                                                <div className="sm:hidden p-4 space-y-2 hover:bg-muted/10">
                                                    <div className="flex items-start justify-between gap-2">
                                                        <div className="min-w-0">
                                                            <div className="font-bold text-sm">{formatCurrency(deposit.amount, deposit.currency)} {deposit.currency}</div>
                                                            <div className="font-mono text-xs text-muted-foreground">{deposit.reference_number}</div>
                                                            <div className="text-xs text-muted-foreground">{deposit.bank_name || "-"}{deposit.notes && <span className="italic ml-1">/ {deposit.notes}</span>}</div>
                                                        </div>
                                                        <div className="flex flex-col items-end gap-1.5 shrink-0">
                                                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${deposit.status === 'matched' ? 'bg-green-100 text-green-700' : 'bg-blue-100 text-blue-700'}`}>
                                                                {deposit.status === 'matched' ? 'Conciliado' : 'Disponible'}
                                                            </span>
                                                            <div className="text-[10px] text-muted-foreground">{new Date(deposit.created_at || "").toLocaleDateString()}</div>
                                                        </div>
                                                    </div>
                                                    {deposit.status !== 'matched' && (
                                                        <div className="flex items-center gap-1.5 pt-1">
                                                            <Button variant="outline" size="sm" className="h-7 text-[10px] flex-1" onClick={() => openReconciliation(deposit)}>Conciliar</Button>
                                                            <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-primary" onClick={() => startEdit(deposit)}><Pencil className="h-3.5 w-3.5" /></Button>
                                                            <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-destructive" onClick={() => handleDelete(deposit.id!)}><Trash2 className="h-3.5 w-3.5" /></Button>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )
                            })()}
                        </div>
                    </CardContent>
                </Card>
            </div>


            {selectedDeposit && (
                <ReconciliationModal
                    deposit={selectedDeposit}
                    transactions={pendingTransactions}
                    onClose={() => setSelectedDeposit(null)}
                    onMatch={handleMatch}
                    onCreateManual={() => setIsManualDialogOpen(true)}
                    matching={matching}
                    searchTerm={txSearchTerm}
                    setSearchTerm={setTxSearchTerm}
                />
            )
            }

            {selectedDeposit && (
                <ManualTransactionDialog
                    isOpen={isManualDialogOpen}
                    onClose={() => setIsManualDialogOpen(false)}
                    initialDepositId={selectedDeposit.id}
                    onSuccess={() => {
                        setSelectedDeposit(null)
                        setIsManualDialogOpen(false)
                        loadDeposits()
                    }}
                />
            )}

            {isMaintenanceOpen && userRole === 'admin' && (
                <MaintenanceModal
                    today={today}
                    onClose={() => setIsMaintenanceOpen(false)}
                    onDeleted={() => loadDeposits()}
                />
            )}
        </div >
    )
}

function ReconciliationModal({
    deposit,
    transactions,
    onClose,
    onMatch,
    matching,
    searchTerm,
    setSearchTerm,
    onCreateManual
}: {
    deposit: BankDeposit,
    transactions: (Transaction & { profiles: { email: string, full_name: string } })[],
    onClose: () => void,
    onMatch: (txId: string) => void,
    onCreateManual: () => void,
    matching: boolean,
    searchTerm: string,
    setSearchTerm: (s: string) => void
}) {
    // Helper to normalize currency codes (e.g. USA -> USD, PERU -> PEN)
    const normalizeCurrency = (code: string) => {
        const map: Record<string, string> = {
            'USA': 'USD',
            'PERU': 'PEN',
            'CHILE': 'CLP',
            'COLOMBIA': 'COP',
            'VENEZUELA': 'VES'
        }
        return map[code] || code
    }

    // Filter matching currency first, then search term
    const filteredTxs = transactions.filter(tx => {
        // Normalize both sides to ensure matching
        const txCurrency = normalizeCurrency(tx.currency_sent)
        const depositCurrency = normalizeCurrency(deposit.currency)

        const currencyMatch = txCurrency === depositCurrency
        if (!currencyMatch) return false

        const searchLower = searchTerm.toLowerCase()
        return (
            tx.profiles?.full_name?.toLowerCase().includes(searchLower) ||
            tx.amount_sent.toString().includes(searchLower) ||
            tx.id?.includes(searchLower)
        )
    })

    return (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/50 backdrop-blur-sm">
            <Card className="w-full max-w-2xl max-h-[92vh] sm:max-h-[90vh] overflow-hidden flex flex-col shadow-2xl animate-in fade-in zoom-in duration-200 rounded-t-2xl sm:rounded-2xl">
                <CardHeader className="border-b pb-3 bg-card">
                    <div className="flex justify-between items-center">
                        <div>
                            <CardTitle>Conciliar Depósito</CardTitle>
                            <CardDescription className="font-mono mt-1 text-primary font-bold">
                                Ref: {deposit.reference_number} • {formatCurrency(deposit.amount, deposit.currency)} {deposit.currency}
                            </CardDescription>
                        </div>
                        <Button variant="ghost" size="icon" onClick={onClose}>
                            <X className="w-4 h-4" />
                        </Button>
                    </div>
                </CardHeader>
                <CardContent className="pt-4 space-y-4 overflow-y-auto flex-1">
                    <div className="relative">
                        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                        <Input
                            placeholder="Buscar operación por nombre o monto..."
                            className="pl-9"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                        />
                    </div>

                    <div className="space-y-2">
                        <div className="flex justify-between items-center">
                            <h4 className="text-sm font-medium text-muted-foreground">Operaciones Pendientes ({filteredTxs.length})</h4>
                            <Button
                                variant="destructive"
                                size="sm"
                                className="h-8 text-[10px] font-bold bg-red-600 hover:bg-red-700 animate-pulse"
                                onClick={onCreateManual}
                            >
                                <Plus className="w-3 h-3 mr-1" /> Crear operación nueva (WhatsApp)
                            </Button>
                        </div>
                        {filteredTxs.length === 0 ? (
                            <div className="text-center py-8 text-muted-foreground border-2 border-dashed rounded-lg">
                                {transactions.length === 0 ? "No hay operaciones pendientes para revisar." : "No se encontraron operaciones coincidentes."}
                            </div>
                        ) : (
                            <div className="space-y-2">
                                {filteredTxs.map(tx => (
                                    <div key={tx.id} className="border rounded-lg p-3 hover:bg-muted/40 transition-colors flex justify-between items-center group">
                                        <div className="space-y-1">
                                            <div className="font-bold flex items-center gap-2">
                                                {tx.profiles?.full_name || 'Usuario desconocido'}
                                                <span className="text-[10px] bg-yellow-100 text-yellow-800 px-1.5 py-0.5 rounded-full font-normal uppercase">
                                                    Por Verificar
                                                </span>
                                            </div>
                                            <div className="text-xs text-muted-foreground">
                                                Enviado: <span className="font-medium text-foreground">{formatCurrency(tx.amount_sent, tx.currency_sent)} {tx.currency_sent}</span>
                                                <span className="mx-1">→</span>
                                                Recibe: {formatCurrency(tx.amount_received, tx.currency_received)} {tx.currency_received}
                                            </div>
                                            <div className="text-[10px] text-muted-foreground">
                                                {new Date(tx.created_at!).toLocaleString()}
                                            </div>
                                        </div>
                                        <Button
                                            size="sm"
                                            className="bg-green-600 hover:bg-green-700 shrink-0"
                                            onClick={() => onMatch(tx.id!)}
                                            disabled={matching}
                                        >
                                            <Check className="w-4 h-4 mr-1" /> Vincular
                                        </Button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </CardContent>
            </Card>
        </div>
    )
}

function MaintenanceModal({
    today,
    onClose,
    onDeleted
}: {
    today: string,
    onClose: () => void,
    onDeleted: () => void
}) {
    const [allAvailable, setAllAvailable] = useState<BankDeposit[]>([])
    const [loading, setLoading] = useState(true)
    const [deleting, setDeleting] = useState(false)
    const [cutoffDate, setCutoffDate] = useState(today)
    const [currencyFilter, setCurrencyFilter] = useState("all")
    const [searchTerm, setSearchTerm] = useState("")
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())

    const loadAvailable = async () => {
        setLoading(true)
        try {
            const data = await BankDepositsService.getAvailable()
            setAllAvailable(data || [])
            setSelectedIds(new Set())
        } catch (error: any) {
            console.error("Error loading available deposits:", error)
            toast.error(`Error al cargar depósitos: ${error.message || "Error desconocido"}`)
        } finally {
            setLoading(false)
        }
    }

    useEffect(() => {
        loadAvailable()
    }, [])

    const filteredDeposits = useMemo(() => {
        const cutoffTime = cutoffDate ? new Date(`${cutoffDate}T00:00:00`).getTime() : null
        const searchLower = searchTerm.toLowerCase().trim()

        return allAvailable.filter(d => {
            if (cutoffTime && d.created_at) {
                const createdTime = new Date(d.created_at).getTime()
                if (createdTime >= cutoffTime) return false
            }
            if (currencyFilter !== "all" && d.currency !== currencyFilter) return false
            if (searchLower) {
                const matchesRef = d.reference_number?.toLowerCase().includes(searchLower)
                const matchesBank = d.bank_name?.toLowerCase().includes(searchLower)
                const matchesNotes = d.notes?.toLowerCase().includes(searchLower)
                const matchesAmount = d.amount?.toString().includes(searchLower)
                if (!matchesRef && !matchesBank && !matchesNotes && !matchesAmount) return false
            }
            return true
        })
    }, [allAvailable, cutoffDate, currencyFilter, searchTerm])

    const allFilteredSelected =
        filteredDeposits.length > 0 &&
        filteredDeposits.every(d => d.id && selectedIds.has(d.id))

    const toggleSelectAll = () => {
        if (allFilteredSelected) {
            const next = new Set(selectedIds)
            filteredDeposits.forEach(d => { if (d.id) next.delete(d.id) })
            setSelectedIds(next)
        } else {
            const next = new Set(selectedIds)
            filteredDeposits.forEach(d => { if (d.id) next.add(d.id) })
            setSelectedIds(next)
        }
    }

    const toggleSelectOne = (id: string) => {
        const next = new Set(selectedIds)
        if (next.has(id)) {
            next.delete(id)
        } else {
            next.add(id)
        }
        setSelectedIds(next)
    }

    const handleDeleteOne = async (id: string) => {
        if (!confirm("¿Eliminar este depósito sin conciliar? Esta acción no se puede deshacer.")) return
        setDeleting(true)
        try {
            await BankDepositsService.delete(id)
            toast.success("Depósito eliminado exitosamente.")
            await loadAvailable()
            onDeleted()
        } catch (error: any) {
            console.error("Error deleting deposit:", error)
            toast.error(`Error al eliminar: ${error.message || "Error desconocido"}`)
        } finally {
            setDeleting(false)
        }
    }

    const handleDeleteSelected = async () => {
        const idsToDelete = filteredDeposits
            .map(d => d.id!)
            .filter(id => id && selectedIds.has(id))

        if (idsToDelete.length === 0) return
        if (!confirm(`¿Está seguro de eliminar ${idsToDelete.length} depósito(s) viejo(s) sin conciliar? Esta acción no se puede deshacer.`)) return

        setDeleting(true)
        try {
            await BankDepositsService.deleteMany(idsToDelete)
            toast.success(`Se eliminaron ${idsToDelete.length} depósito(s) exitosamente.`)
            await loadAvailable()
            onDeleted()
        } catch (error: any) {
            console.error("Error bulk deleting deposits:", error)
            toast.error(`Error al eliminar depósitos: ${error.message || "Error desconocido"}`)
        } finally {
            setDeleting(false)
        }
    }

    const selectedVisibleCount = filteredDeposits.filter(d => d.id && selectedIds.has(d.id)).length

    return (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/50 backdrop-blur-sm">
            <Card className="w-full max-w-3xl max-h-[92vh] sm:max-h-[90vh] overflow-hidden flex flex-col shadow-2xl animate-in fade-in zoom-in duration-200 rounded-t-2xl sm:rounded-2xl">
                <CardHeader className="border-b pb-3 bg-card">
                    <div className="flex justify-between items-start gap-2">
                        <div>
                            <CardTitle className="flex items-center gap-2 text-lg">
                                <Database className="w-5 h-5 text-amber-600" />
                                Mantenimiento BD — Depósitos Sin Conciliar
                            </CardTitle>
                            <CardDescription className="mt-1">
                                Depósitos antiguos que quedaron en estado &quot;Disponible&quot; sin conciliar.
                            </CardDescription>
                        </div>
                        <Button variant="ghost" size="icon" onClick={onClose} disabled={deleting}>
                            <X className="w-4 h-4" />
                        </Button>
                    </div>
                </CardHeader>
                <CardContent className="pt-4 space-y-4 overflow-y-auto flex-1">
                    {/* Filters */}
                    <div className="flex flex-col sm:flex-row gap-2 sm:items-center justify-between bg-muted/40 p-3 rounded-lg border">
                        <div className="flex flex-wrap items-center gap-2">
                            <div className="flex items-center gap-1.5">
                                <span className="text-xs font-medium text-muted-foreground whitespace-nowrap">Anteriores a:</span>
                                <input
                                    type="date"
                                    className="h-8 rounded-md border border-input bg-background px-2 py-1 text-xs"
                                    value={cutoffDate}
                                    onChange={e => setCutoffDate(e.target.value)}
                                />
                            </div>
                            <div className="flex items-center gap-1.5">
                                <span className="text-xs font-medium text-muted-foreground whitespace-nowrap">Moneda:</span>
                                <select
                                    className="h-8 rounded-md border border-input bg-background px-2 py-1 text-xs"
                                    value={currencyFilter}
                                    onChange={e => setCurrencyFilter(e.target.value)}
                                >
                                    <option value="all">Todas</option>
                                    <option value="VES">Bolívares (VES)</option>
                                    <option value="USD">Dólares (USD)</option>
                                    <option value="PEN">Soles (PEN)</option>
                                    <option value="COP">Pesos (COP)</option>
                                    <option value="CLP">Pesos (CLP)</option>
                                </select>
                            </div>
                        </div>
                        <div className="relative flex-1 sm:max-w-xs">
                            <Search className="absolute left-2.5 top-2 h-4 w-4 text-muted-foreground" />
                            <Input
                                placeholder="Buscar referencia, banco, monto..."
                                className="pl-8 h-8 text-xs"
                                value={searchTerm}
                                onChange={e => setSearchTerm(e.target.value)}
                            />
                        </div>
                    </div>

                    {/* Action Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="flex items-center gap-2 text-xs font-medium cursor-pointer select-none">
                            <input
                                type="checkbox"
                                className="h-4 w-4 rounded border-gray-300 accent-primary cursor-pointer"
                                checked={allFilteredSelected}
                                onChange={toggleSelectAll}
                                disabled={filteredDeposits.length === 0 || deleting}
                            />
                            <span>
                                Seleccionar todos ({filteredDeposits.length} encontrado{filteredDeposits.length === 1 ? "" : "s"})
                            </span>
                        </label>
                        <div className="flex items-center gap-2">
                            <Button
                                variant="outline"
                                size="sm"
                                className="h-8 text-xs"
                                onClick={loadAvailable}
                                disabled={loading || deleting}
                            >
                                <RefreshCw className={`h-3.5 w-3.5 mr-1 ${loading ? 'animate-spin' : ''}`} />
                                Actualizar
                            </Button>
                            <Button
                                variant="destructive"
                                size="sm"
                                className="h-8 text-xs"
                                onClick={handleDeleteSelected}
                                disabled={selectedVisibleCount === 0 || deleting}
                            >
                                <Trash2 className="h-3.5 w-3.5 mr-1" />
                                {deleting ? "Eliminando..." : `Eliminar seleccionados (${selectedVisibleCount})`}
                            </Button>
                        </div>
                    </div>

                    {/* List */}
                    <div className="rounded-md border">
                        {loading ? (
                            <div className="p-8 text-center text-sm text-muted-foreground">
                                Cargando depósitos sin conciliar...
                            </div>
                        ) : filteredDeposits.length === 0 ? (
                            <div className="p-8 text-center text-sm text-muted-foreground">
                                No hay depósitos antiguos sin conciliar con los filtros actuales.
                            </div>
                        ) : (
                            <div className="divide-y max-h-[45vh] overflow-y-auto">
                                {filteredDeposits.map(deposit => {
                                    const isChecked = !!(deposit.id && selectedIds.has(deposit.id))
                                    return (
                                        <div
                                            key={deposit.id}
                                            className={`flex items-center justify-between gap-3 p-3 text-sm hover:bg-muted/30 transition-colors ${isChecked ? 'bg-destructive/5' : ''}`}
                                        >
                                            <div className="flex items-center gap-3 min-w-0">
                                                <input
                                                    type="checkbox"
                                                    className="h-4 w-4 rounded border-gray-300 accent-primary cursor-pointer shrink-0"
                                                    checked={isChecked}
                                                    onChange={() => deposit.id && toggleSelectOne(deposit.id)}
                                                    disabled={deleting}
                                                />
                                                <div className="min-w-0">
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        <span className="font-bold">
                                                            {formatCurrency(deposit.amount, deposit.currency)} {deposit.currency}
                                                        </span>
                                                        <span className="font-mono text-xs text-muted-foreground">
                                                            {deposit.reference_number}
                                                        </span>
                                                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-700 font-semibold">
                                                            Disponible
                                                        </span>
                                                    </div>
                                                    <div className="text-xs text-muted-foreground truncate">
                                                        {deposit.created_at ? new Date(deposit.created_at).toLocaleDateString() : "-"}
                                                        {" • "}
                                                        {deposit.bank_name || "Sin banco"}
                                                        {deposit.notes ? ` / ${deposit.notes}` : ""}
                                                    </div>
                                                </div>
                                            </div>
                                            <Button
                                                variant="ghost"
                                                size="icon"
                                                className="h-8 w-8 text-muted-foreground hover:text-destructive shrink-0"
                                                onClick={() => deposit.id && handleDeleteOne(deposit.id)}
                                                disabled={deleting}
                                                title="Eliminar depósito"
                                            >
                                                <Trash2 className="h-4 w-4" />
                                            </Button>
                                        </div>
                                    )
                                })}
                            </div>
                        )}
                    </div>
                </CardContent>
            </Card>
        </div>
    )
}
