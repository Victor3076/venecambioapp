"use client"

import { useState, useEffect } from "react"
import { toast } from "sonner"
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Calculator, X, Copy, Check, AlertCircle } from "lucide-react"
import { RatesService, RatesData } from "@/services/rates"
import { calculateRate, formatRate, getRateDecimals, formatCurrency, parseFormattedNumber, isInversePair } from "@/lib/rates-utils"
import { CURRENCY_LABELS, SUPPORTED_REGIONS, MINIMUM_AMOUNTS } from "@/lib/constants"

interface QuoteCalculatorDialogProps {
    isOpen: boolean
    onClose: () => void
}

const WHATSAPP_CURRENCY_NAMES: Record<string, string> = {
    PEN: "Soles   🇵🇪",
    CLP: "Pesos Chilenos  🇨🇱",
    COP: "Pesos Colombianos  🇨🇴",
    USD: "Dólares  🇺🇸",
    VES: "Bs  🇻🇪",
}

export function QuoteCalculatorDialog({ isOpen, onClose }: QuoteCalculatorDialogProps) {
    const [rates, setRates] = useState<RatesData | null>(null)
    const [amountInput, setAmountInput] = useState<string>("100")
    const [sourceCurrency, setSourceCurrency] = useState<string>("PEN")
    const [targetCurrency, setTargetCurrency] = useState<string>("VES")
    const [amountReceived, setAmountReceived] = useState<string>("0")
    const [amountBcv, setAmountBcv] = useState<string>("0")
    const [copied, setCopied] = useState(false)

    const amountSent = parseFormattedNumber(amountInput)
    const minAmount = MINIMUM_AMOUNTS[sourceCurrency] || 0
    const isBelowMin = amountSent < minAmount

    useEffect(() => {
        if (!isOpen) return

        RatesService.getLatest().then((ratesData) => {
            if (ratesData) setRates(ratesData)
        })

        const unsubscribe = RatesService.subscribe((newRates) => {
            setRates(newRates)
        })

        return () => unsubscribe()
    }, [isOpen])

    const updateCalculation = (value: string, direction: 'sent' | 'received' | 'bcv') => {
        if (!rates) return

        const getPrice = (code: string) => {
            return rates.usdt_prices[code as keyof typeof rates.usdt_prices] || 0
        }

        const sourcePrice = getPrice(sourceCurrency)
        const targetPrice = getPrice(targetCurrency)
        const bcvRate = rates.usdt_prices.BCV || 1

        const marginKey = `${sourceCurrency}_${targetCurrency}`
        const margin = rates.margins[marginKey] || rates.margins["GENERIC"] || 0

        const rawRate = calculateRate(targetCurrency, sourceCurrency, targetPrice, sourcePrice, margin)
        const decimals = getRateDecimals(targetCurrency, sourceCurrency)
        const rate = Number(rawRate.toFixed(decimals))

        const isInverse = isInversePair(targetCurrency, sourceCurrency)

        if (direction === 'sent') {
            const numericValue = parseFormattedNumber(value)
            setAmountInput(value)
            const result = isInverse ? (rate > 0 ? numericValue / rate : 0) : numericValue * rate
            setAmountReceived(formatCurrency(result, targetCurrency))
            if (targetCurrency === 'VES') {
                setAmountBcv(formatCurrency(result / bcvRate, 'USD'))
            }
        } else if (direction === 'received') {
            const numericValue = parseFormattedNumber(value)
            setAmountReceived(value)
            const result = isInverse ? numericValue * rate : (rate > 0 ? numericValue / rate : 0)
            setAmountInput(formatCurrency(result, sourceCurrency))
            if (targetCurrency === 'VES') {
                setAmountBcv(formatCurrency(numericValue / bcvRate, 'USD'))
            }
        } else if (direction === 'bcv') {
            const numericValue = parseFormattedNumber(value)
            setAmountBcv(value)
            if (targetCurrency === 'VES') {
                const amountRec = numericValue * bcvRate
                setAmountReceived(formatCurrency(amountRec, targetCurrency))
                const resultSent = isInverse ? amountRec * rate : (rate > 0 ? amountRec / rate : 0)
                setAmountInput(formatCurrency(resultSent, sourceCurrency))
            }
        }
    }

    useEffect(() => {
        if (rates) {
            updateCalculation(amountInput, 'sent')
        }
    }, [sourceCurrency, targetCurrency, rates])

    const getActiveRate = () => {
        if (!rates) return "Cargando..."

        const getPrice = (code: string) => {
            return rates.usdt_prices[code as keyof typeof rates.usdt_prices] || 0
        }

        const sourcePrice = getPrice(sourceCurrency)
        const targetPrice = getPrice(targetCurrency)

        const marginKey = `${sourceCurrency}_${targetCurrency}`
        const margin = rates.margins[marginKey] || rates.margins["GENERIC"] || 0
        const rawRate = calculateRate(targetCurrency, sourceCurrency, targetPrice, sourcePrice, margin)
        const formattedRate = formatRate(rawRate, targetCurrency, sourceCurrency)

        if (isInversePair(targetCurrency, sourceCurrency)) {
            return `1 ${targetCurrency} = ${formattedRate} ${sourceCurrency}`
        }
        return `1 ${sourceCurrency} = ${formattedRate} ${targetCurrency}`
    }

    const buildWhatsAppMessage = () => {
        const sentFormatted = formatCurrency(parseFormattedNumber(amountInput), sourceCurrency)
        const receivedFormatted = formatCurrency(parseFormattedNumber(amountReceived), targetCurrency)
        const sourceLabel = WHATSAPP_CURRENCY_NAMES[sourceCurrency] || sourceCurrency
        const targetLabel = WHATSAPP_CURRENCY_NAMES[targetCurrency] || targetCurrency

        const lines = [
            `💱 *Cotización Venecambio* ✨`,
            ``,
            `📤 *Envías:* ${sentFormatted} ${sourceLabel}`,
            ``,
            `📥 *Recibes:* ${receivedFormatted} ${targetLabel}`,
        ]

        if (targetCurrency === 'VES') {
            const bcvFormatted = formatCurrency(parseFormattedNumber(amountBcv), 'USD')
            lines.push(``)
            lines.push(`💵 *Equivale a:* ${bcvFormatted} Dólares  a tasa BCV`)
        }

        lines.push(``)
        lines.push(`🌐 Puedes consultar en venecambio.com`)

        return lines.join('\n')
    }

    const handleCopy = async () => {
        const message = buildWhatsAppMessage()
        try {
            await navigator.clipboard.writeText(message)
            setCopied(true)
            toast.success("Cotización copiada para enviar por WhatsApp")
            setTimeout(() => setCopied(false), 2000)
        } catch (err) {
            console.error("Error copying quote:", err)
            toast.error("No se pudo copiar al portapapeles")
        }
    }

    if (!isOpen) return null

    return (
        <div
            className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50 backdrop-blur-sm animate-in fade-in duration-200"
            onClick={onClose}
        >
            <Card
                className="w-full max-w-md shadow-2xl border-none ring-1 ring-black/5 bg-white rounded-2xl overflow-hidden"
                onClick={(e) => e.stopPropagation()}
            >
                <CardHeader className="border-b relative">
                    <CardTitle className="flex items-center gap-2">
                        <Calculator className="w-5 h-5 text-primary" />
                        Calculadora de Envío
                    </CardTitle>
                    <CardDescription>Cotiza tu envío en segundos</CardDescription>
                    <Button
                        variant="ghost"
                        size="icon"
                        onClick={onClose}
                        className="absolute right-4 top-4 rounded-full"
                        type="button"
                    >
                        <X className="h-4 w-4" />
                    </Button>
                </CardHeader>

                <CardContent className="space-y-4 pt-5">
                    <div className="space-y-2">
                        <label className="text-sm font-medium">Envías</label>
                        <div className="flex flex-col sm:flex-row gap-2">
                            <Input
                                type="text"
                                placeholder="1.000,00"
                                value={amountInput}
                                onBlur={() => setAmountInput(formatCurrency(parseFormattedNumber(amountInput), sourceCurrency))}
                                onChange={(e) => updateCalculation(e.target.value, 'sent')}
                                onClick={(e) => (e.target as HTMLInputElement).select()}
                                className={`font-bold text-lg ${isBelowMin ? "border-red-500" : ""}`}
                                autoFocus
                            />
                            <select
                                value={sourceCurrency}
                                onChange={(e) => {
                                    const newSource = e.target.value
                                    setSourceCurrency(newSource)
                                    if (newSource === targetCurrency) {
                                        setTargetCurrency(newSource === 'VES' ? 'PEN' : 'VES')
                                    }
                                }}
                                className="h-10 w-full sm:w-[160px] rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                            >
                                {SUPPORTED_REGIONS.filter(r => r !== 'VES').map(region => (
                                    <option key={region} value={region}>
                                        {CURRENCY_LABELS[region]} {region}
                                    </option>
                                ))}
                            </select>
                        </div>
                        {isBelowMin && (
                            <p className="text-[10px] text-red-500 font-bold flex items-center gap-1 animate-pulse">
                                <AlertCircle className="w-3 h-3" />
                                Monto mínimo: {minAmount} {sourceCurrency}
                            </p>
                        )}
                    </div>

                    <div className="space-y-2">
                        <label className="text-sm font-medium">Reciben</label>
                        <div className="flex flex-col sm:flex-row gap-2">
                            <Input
                                type="text"
                                value={amountReceived}
                                onChange={(e) => updateCalculation(e.target.value, 'received')}
                                onClick={(e) => (e.target as HTMLInputElement).select()}
                                className="bg-background font-bold text-lg"
                            />
                            <select
                                value={targetCurrency}
                                onChange={(e) => setTargetCurrency(e.target.value)}
                                className="h-10 w-full sm:w-[160px] rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                            >
                                {SUPPORTED_REGIONS.filter(region => region !== sourceCurrency).map(region => (
                                    <option key={region} value={region}>
                                        {CURRENCY_LABELS[region]} {region}
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>

                    {targetCurrency === 'VES' && (
                        <div className="space-y-2 animate-in slide-in-from-top-2 duration-300">
                            <label className="text-sm font-medium flex items-center gap-1.5">
                                <span className="bg-primary/10 text-primary p-1 rounded text-[10px] font-bold">BCV</span>
                                Equivale a:
                            </label>
                            <div className="flex gap-2">
                                <div className="relative flex-1">
                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground font-bold">$</span>
                                    <Input
                                        type="text"
                                        value={amountBcv}
                                        onBlur={() => setAmountBcv(formatCurrency(parseFormattedNumber(amountBcv), 'USD'))}
                                        onChange={(e) => updateCalculation(e.target.value, 'bcv')}
                                        onClick={(e) => (e.target as HTMLInputElement).select()}
                                        className="pl-7 bg-muted/30 font-bold border-primary/20"
                                    />
                                </div>
                                <div className="w-[110px] h-10 rounded-md border border-input bg-muted/10 px-3 py-2 text-xs flex items-center justify-center font-bold text-muted-foreground uppercase">
                                    Dólares
                                </div>
                            </div>
                            <p className="text-[10px] text-muted-foreground italic px-1">
                                * Referencia calculada a tasa oficial BCV ({rates?.usdt_prices.BCV})
                            </p>
                        </div>
                    )}

                    <div className="pt-2 border-t text-sm flex justify-between items-center">
                        <span className="text-muted-foreground font-medium">Tasa de cambio:</span>
                        <span className="font-bold text-primary">{getActiveRate()}</span>
                    </div>

                    <div className="rounded-lg bg-muted/50 border p-3 text-xs whitespace-pre-line text-muted-foreground font-mono leading-relaxed">
                        {buildWhatsAppMessage()}
                    </div>
                </CardContent>

                <CardFooter className="border-t bg-muted/30 p-4 gap-3">
                    <Button type="button" variant="outline" onClick={onClose}>
                        Cerrar
                    </Button>
                    <Button
                        type="button"
                        className="flex-1 bg-green-600 hover:bg-green-700 text-white font-semibold"
                        onClick={handleCopy}
                        disabled={!rates}
                    >
                        {copied ? (
                            <>
                                <Check className="w-4 h-4 mr-2" />
                                ¡Copiado!
                            </>
                        ) : (
                            <>
                                <Copy className="w-4 h-4 mr-2" />
                                Copiar para WhatsApp
                            </>
                        )}
                    </Button>
                </CardFooter>
            </Card>
        </div>
    )
}
