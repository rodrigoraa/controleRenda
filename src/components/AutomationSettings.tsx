import { useState, type ReactNode } from "react";
import { Alert, Button, Checkbox, NativeSelect, TextInput } from "@mantine/core";
import { bankNames } from "../lib/bank-feed";
import { alertLabels, type AlertKey, type Rule } from "../lib/automation";
import { dateLabel, money } from "../lib/finance";
import type { Ledger } from "../lib/ledger";
import type { StatementRow } from "../lib/statements";
import { instrumentOptions, type Write } from "./LedgerForms";

type Run = (fn: () => Promise<void>) => Promise<void>;
type Props = { ledger: Ledger; write: Write; run: Run; busy: boolean };
function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="ledger-panel ledger-disclosure">
      <summary>{title}</summary>
      <div className="ledger-form">{children}</div>
    </details>
  );
}
function Devices({ ledger, write, run, busy }: Props) {
  const [token, setToken] = useState("");
  return (
    <Panel title="Atalhos do iPhone">
      <ol>
        <li>Gere uma chave por aparelho e copie-a para o Atalho. Ela aparece uma única vez.</li>
        <li>
          No Atalhos, abra Automação → Transação → Quando eu aproximar. Escolha o cartão e a execução imediata, se
          disponível.
        </li>
        <li>
          Gere um UUID por compra, formate a data em ISO 8601 com fuso e multiplique o valor em reais por 100,
          arredondando para inteiro.
        </li>
        <li>
          Adicione Obter Conteúdo de URL. Use POST em <code>{location.origin}/api/captures</code>, cabeçalho
          Authorization com <code>Bearer SUA_CHAVE</code> e corpo JSON.
        </li>
        <li>
          Envie eventId (UUID), amount (centavos, número) e occurredAt (data). Se disponíveis, inclua merchant, card
          (apelido), method (credit ou debit) e instrumentId. Não envie o número do cartão. Em reenvios, reutilize o
          mesmo evento.
        </li>
      </ol>
      <p>
        Se o valor não estiver disponível, aguarde o banco. O aviso provisório não altera o saldo. Confirme o vínculo na
        compra oficial.
      </p>
      <details>
        <summary>Identificadores opcionais</summary>
        {ledger.instruments
          .filter((i) => i.institution)
          .map((i) => (
            <p key={i.id}>
              {i.name} · <code>{i.id}</code>
            </p>
          ))}
      </details>
      <form
        className="ledger-form"
        onSubmit={(e) => {
          e.preventDefault();
          const name = new FormData(e.currentTarget).get("name");
          void run(async () => setToken((await write<{ token: string }>("/ledger/devices", "POST", { name })).token));
        }}
      >
        <TextInput name="name" label="Nome do dispositivo" maxLength={60} required />
        <Button type="submit" disabled={busy || !!token}>
          Gerar chave
        </Button>
      </form>
      {token && (
        <Alert>
          <code>{token}</code>
          <Button variant="subtle" onClick={() => setToken("")}>
            Ocultar chave
          </Button>
        </Alert>
      )}
      {ledger.devices?.map((d) => (
        <div className="ledger-inline" key={d.id}>
          {d.name}
          <Button
            color="red"
            variant="subtle"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await write("/ledger/devices/" + d.id, "DELETE");
                setToken("");
              })
            }
          >
            Revogar
          </Button>
        </div>
      ))}
    </Panel>
  );
}
function Rules({ ledger, write, run, busy }: Props) {
  const [editing, edit] = useState<Rule>();
  return (
    <Panel title="Regras de categoria">
      <p>Vale para novos lançamentos. A regra compatível alterada por último tem prioridade.</p>
      <form
        className="ledger-form"
        key={editing?.id ?? "add"}
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const data = Object.fromEntries([...new FormData(form)].filter(([, v]) => !!v));
          void run(async () => {
            await write("/ledger/rules", "PUT", { ...data, id: editing?.id });
            edit(undefined);
            form.reset();
          });
        }}
      >
        <TextInput
          name="pattern"
          label="Estabelecimento ou trecho da descrição"
          defaultValue={editing?.pattern}
          required
          maxLength={160}
        />
        <TextInput name="category" label="Categoria" defaultValue={editing?.category} required maxLength={50} />
        <NativeSelect
          name="institution"
          label="Banco"
          defaultValue={editing?.institution ?? ""}
          data={[
            { value: "", label: "Todos" },
            ...Object.entries(bankNames).map(([value, label]) => ({ value, label })),
          ]}
        />
        <NativeSelect
          name="method"
          label="Modalidade"
          defaultValue={editing?.method ?? ""}
          data={[
            { value: "", label: "Todas" },
            { value: "debit", label: "Débito" },
            { value: "credit", label: "Crédito" },
            { value: "pix", label: "Pix" },
            { value: "cash", label: "Dinheiro" },
          ]}
        />
        <Button type="submit" disabled={busy}>
          Salvar regra
        </Button>
      </form>
      {ledger.rules?.map((r) => (
        <div key={r.id} className="ledger-inline">
          {r.pattern} · {r.category}
          <Button variant="subtle" onClick={() => edit(r)}>
            Editar
          </Button>
          <Button
            variant="subtle"
            color="red"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await write("/ledger/rules/" + r.id, "DELETE");
                edit(undefined);
              })
            }
          >
            Excluir
          </Button>
        </div>
      ))}
    </Panel>
  );
}
const labels = { existing: "Já existe", possible: "Possível duplicidade", review: "Revisar tipo", new: "Nova" };
type Preview = { status: keyof typeof labels; candidates: string[] }[];
function Statements({ ledger, write, busy, run }: Props) {
  const instruments = ledger.instruments.filter((i) => !i.replacementId && !i.legacy);
  const [instrumentId, choose] = useState(instruments[0]?.id ?? "");
  const [data, set] = useState<{ digest: string; rows: StatementRow[]; preview: Preview }>();
  const [selected, select] = useState<number[]>([]);
  return (
    <Panel title="Importar extrato">
      <p>
        OFX, CSV ou primeira planilha XLSX em reais. Use Data, Descrição, Valor com sinal e, se houver, ID e Operação.
        PDF somente com texto e sinal explícito. Até 1.000 linhas e 5 MB.
      </p>
      {instruments.length ? (
        <>
          <NativeSelect
            label="Conta ou cartão"
            data={instrumentOptions(instruments)}
            value={instrumentId}
            disabled={busy}
            onChange={(e) => {
              choose(e.currentTarget.value);
              set(undefined);
            }}
          />
          <input
            aria-label="Selecionar extrato"
            type="file"
            disabled={busy}
            accept=".ofx,.csv,.xlsx,.pdf"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              set(undefined);
              if (file)
                void run(async () => {
                  const parsed = await (await import("../lib/read-statement")).readStatement(file);
                  const { preview } = await write<{ preview: Preview }>("/ledger/statements", "POST", {
                    ...parsed,
                    instrumentId,
                  });
                  set({ ...parsed, preview });
                  select(preview.flatMap((p, i) => (p.status === "new" ? [i] : [])));
                });
            }}
          />
        </>
      ) : (
        <p>Cadastre uma conta ou cartão primeiro.</p>
      )}
      {data && (
        <>
          <p>
            {data.rows.length} movimentações · Entradas {money(data.rows.reduce((s, r) => s + Math.max(0, r.value), 0))}{" "}
            · Saídas {money(data.rows.reduce((s, r) => s - Math.min(0, r.value), 0))}
          </p>
          {Object.entries(labels).map(([v, label]) => (
            <span key={v}>
              {label} · {data.preview.filter((p) => p.status === v).length}
            </span>
          ))}
          <Button
            variant="light"
            onClick={() => select(data.preview.flatMap((p, i) => (["new", "review"].includes(p.status) ? [i] : [])))}
          >
            Selecionar novas e a revisar
          </Button>
          <div className="statement-rows">
            {data.rows.map((row, i) => (
              <Checkbox
                key={i}
                checked={selected.includes(i)}
                disabled={data.preview[i].status === "existing" || busy}
                onChange={(e) => select(e.currentTarget.checked ? [...selected, i] : selected.filter((n) => n !== i))}
                label={dateLabel(row.date) + " · " + row.description + " · " + money(row.value)}
                description={[labels[data.preview[i].status], ...data.preview[i].candidates].join(" · ")}
              />
            ))}
          </div>
          <Button
            disabled={busy || !selected.length}
            onClick={() =>
              void run(async () => {
                await write("/ledger/statements", "POST", {
                  rows: data.rows,
                  digest: data.digest,
                  instrumentId,
                  selected,
                  confirmedPossible: selected.filter((i) => data.preview[i].status === "possible"),
                });
                set(undefined);
              })
            }
          >
            Confirmar importação ({selected.length})
          </Button>
        </>
      )}
      {ledger.batches?.map((b) => (
        <div key={b.id}>
          {new Date(b.created).toLocaleString("pt-BR")} · {b.count} linhas
          <Button
            variant="subtle"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await write("/ledger/statements/" + b.id, "DELETE");
                set(undefined);
              })
            }
          >
            Desfazer importação
          </Button>
        </div>
      ))}
    </Panel>
  );
}
function Preferences({ ledger, write, run, busy }: Props) {
  const muted = ledger.muted ?? [];
  async function push(enable: boolean) {
    if (enable && (await Notification.requestPermission()) !== "granted")
      throw new Error("Permita notificações no dispositivo.");
    await navigator.serviceWorker.register("/sw.js");
    const reg = await navigator.serviceWorker.ready;
    const current = await reg.pushManager.getSubscription();
    if (enable) {
      const sub =
        current ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: ledger.pushKey }));
      await write("/ledger/push", "PUT", sub.toJSON());
    } else if (current) {
      await write("/ledger/push", "DELETE", { endpoint: current.endpoint });
      await current.unsubscribe();
    }
  }
  return (
    <Panel title="Avisos">
      {(Object.keys(alertLabels) as AlertKey[]).map((key) => (
        <Checkbox
          key={key}
          label={alertLabels[key]}
          checked={!muted.includes(key)}
          disabled={busy}
          onChange={() =>
            void run(() =>
              write("/ledger/alerts", "PUT", {
                muted: muted.includes(key) ? muted.filter((v) => v !== key) : [...muted, key],
              }),
            )
          }
        />
      ))}
      {ledger.pushKey && "PushManager" in window && "serviceWorker" in navigator && "Notification" in window ? (
        <>
          <Button disabled={busy} onClick={() => void run(() => push(true))}>
            Ativar neste aparelho
          </Button>
          <Button variant="light" disabled={busy} onClick={() => void run(() => push(false))}>
            Desativar neste aparelho
          </Button>
        </>
      ) : (
        <p>Para avisos fora do app, configure Web Push no servidor. No iPhone, adicione o site à Tela de Início.</p>
      )}
    </Panel>
  );
}
export function AutomationSettings(props: Props) {
  return (
    <>
      <Devices {...props} />
      <Statements {...props} />
      <Rules {...props} />
      <Preferences {...props} />
    </>
  );
}
