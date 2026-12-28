import type { Instrument, Movement } from "../lib/ledger";
import { money } from "../lib/finance";
import { summarizeStatement } from "../lib/statement-summary";

export function StatementSummary({ rows, instruments, today, instrument }: {
  rows: Movement[]; instruments: Instrument[]; today: string; instrument: string;
}) {
  const totals = summarizeStatement(rows, instruments, today, instrument);
  const cardOnly = instruments.some(item => item.id === instrument && item.kind === "card");
  return <div className="ledger-statement-summary" role="status" aria-atomic="true">
    {!cardOnly && <dl className="ledger-results">
      <div><dt>Entradas realizadas</dt><dd>{money(totals.incoming)}</dd></div>
      <div><dt>Saídas realizadas</dt><dd>{money(totals.outgoing)}</dd></div>
      {totals.hasTransfers && <div><dt>Transferências líquidas</dt><dd>{money(totals.transfers)}</dd></div>}
      <div className={totals.net < 0 ? "ledger-net is-negative" : "ledger-net"}><dt>Variação de caixa</dt><dd>{money(totals.net)}</dd></div>
    </dl>}
    {(cardOnly || totals.credit !== 0) && <div>Gastos no crédito após estornos · <strong>{money(totals.credit)}</strong></div>}
    {totals.plannedCredit !== 0 && <div>Gastos previstos no crédito · {money(totals.plannedCredit)}</div>}
    {totals.plannedIn > 0 && <div>Entradas previstas · {money(totals.plannedIn)}</div>}
    {totals.plannedOut > 0 && <div>Saídas previstas · {money(totals.plannedOut)}</div>}
    {totals.pending > 0 && <div>Pendentes fora do cálculo · {totals.pending}</div>}
    {totals.excluded > 0 && <div>Lançamentos em contas fora do saldo · {totals.excluded}</div>}
    <small>{cardOnly ? "O pagamento da fatura entra no caixa da conta pagadora."
      : "Caixa dos resultados filtrados. O crédito só afeta o caixa ao pagar a fatura."}</small>
  </div>;
}
