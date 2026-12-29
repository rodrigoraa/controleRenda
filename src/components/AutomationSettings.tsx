import { useState, type ReactNode } from "react";
import { Alert, Button, Checkbox, NativeSelect, Switch, TextInput } from "@mantine/core";
import { useClipboard } from "@mantine/hooks";
import { Check, Copy, KeyRound, Smartphone } from "lucide-react";
import { bankNames } from "../lib/bank-feed";
import { alertLabels, type AlertKey, type Rule } from "../lib/automation";
import { dateLabel, money } from "../lib/finance";
import type { Ledger } from "../lib/ledger";
import type { StatementRow } from "../lib/statements";
import { instrumentOptions, type Write } from "./LedgerForms";

export type SettingsActions = {
  ledger: Ledger; write: Write; run: (fn: () => Promise<void>) => Promise<void>; busy: boolean;
};

function CopyValue({ value, label, children }: { value: string; label: string; children?: ReactNode }) {
  const clipboard = useClipboard();
  return <div>
    <div className="settings-copy">
      <code>{children ?? value}</code>
      <Button variant="subtle" aria-label={clipboard.copied ? "Copiado" : label} title={label}
        onClick={() => clipboard.copy(value)}>
        {clipboard.copied ? <Check size={18} /> : <Copy size={18} />}
      </Button>
    </div>
    <small role="status">{clipboard.error ? "Selecione o texto e copie manualmente." : clipboard.copied && "Copiado"}</small>
  </div>;
}

export function Devices({ ledger, write, run, busy }: SettingsActions) {
  const [token, setToken] = useState("");
  const [revoking, setRevoking] = useState("");
  const linked = ledger.instruments.filter(i => i.institution);
  return <>
    <p>Receba avisos de compras do Apple Pay em Pendências. O saldo só muda com a movimentação oficial.</p>
    {!!ledger.devices?.length && <div>
      <h3>Dispositivos com acesso</h3>
      {ledger.devices.map(d => <div className="settings-device" key={d.id}>
        <div className="settings-row">
          <Smartphone size={19} aria-hidden="true" /><span>{d.name}</span>
          <Button variant="subtle" color="red" disabled={busy || !!token} size="sm"
            aria-label={`Revogar acesso de ${d.name}`} onClick={() => setRevoking(d.id)}>Revogar</Button>
        </div>
        {revoking === d.id && <Alert color="yellow">
          O aparelho deixará de enviar avisos. As compras já registradas serão mantidas.
          <div className="ledger-inline">
            <Button color="red" disabled={busy} onClick={() => void run(async () => {
              await write("/ledger/devices/" + d.id, "DELETE");
              setRevoking("");
            })}>Confirmar revogação</Button>
            <Button variant="subtle" disabled={busy} onClick={() => setRevoking("")}>Cancelar</Button>
          </div>
        </Alert>}
      </div>)}
    </div>}
    <div>
      <h3>Endereço para o atalho</h3>
      <CopyValue value={location.origin + "/api/captures"} label="Copiar endereço">
        {location.origin}<wbr />/api/captures
      </CopyValue>
    </div>
    {token ? <div className="settings-key">
      <h3>Chave do dispositivo</h3>
      <p>Copie a chave antes de sair. Ela só aparece uma vez. Evite compartilhar prints desta tela.</p>
      <CopyValue value={token} label="Copiar chave" />
      <Button variant="light" onClick={() => setToken("")}>Ocultar chave</Button>
    </div> : <form className="ledger-form" onSubmit={event => {
      event.preventDefault();
      const name = new FormData(event.currentTarget).get("name");
      setRevoking("");
      void run(async () => setToken((await write<{ token: string }>("/ledger/devices", "POST", { name })).token));
    }}>
      <TextInput name="name" label="Nome do dispositivo" placeholder="Ex. iPhone pessoal" maxLength={60} required />
      <Button leftSection={<KeyRound size={17} />} type="submit" disabled={busy}>Gerar chave</Button>
    </form>}
    <details>
      <summary>Como configurar no iPhone</summary>
      <ol>
        <li>Crie uma chave por aparelho. No app Atalhos, abra Automação → Transação → Quando eu aproximar. Escolha o cartão e a execução imediata, se disponível.</li>
        <li>Use o Valor da transação em reais. Multiplique por 100 e arredonde para inteiro. Se o valor estiver vazio, aguarde o banco.</li>
        <li>Formate a data atual em ISO 8601 com fuso. Para o identificador, use um UUID ou combine a data no formato <code>yyyyMMddHHmmssSSS</code>, um hífen e um número aleatório de seis dígitos, sem espaços.</li>
        <li>Em Obter Conteúdo de URL, use o endereço acima e o método POST. Em Cabeçalhos, defina <code>Authorization</code> como <code>Bearer SUA_CHAVE</code> e <code>Content-Type</code> como <code>application/json</code>.</li>
        <li>No corpo JSON, preencha <code>eventId</code> com o identificador, <code>amount</code> com o número em centavos, <code>occurredAt</code> com a data e <code>source</code> com <code>wallet</code>. Ao reenviar o mesmo aviso, reutilize o identificador e os dados originais.</li>
      </ol>
      <p>Quando a compra chegar pelo banco, confirme o vínculo no Controle Renda.</p>
    </details>
    <details>
      <summary>Identificadores opcionais</summary>
      <p>Use <code>merchant</code> para o comerciante e <code>card</code> para o apelido do cartão. Nunca envie o número completo. Omita campos vazios.</p>
      <p>Se souber a modalidade, use <code>method</code> com <code>credit</code> ou <code>debit</code>. Para <code>instrumentId</code>, escolha o cartão no crédito ou a conta de origem no débito.</p>
      {linked.map(i => <div key={i.id}>
        <strong>{i.name}</strong>
        <CopyValue value={i.id} label={`Copiar identificador de ${i.name}`} />
      </div>)}
    </details>
  </>;
}
export function Rules({ ledger, write, run, busy }: SettingsActions) {
  const [editing, edit] = useState<Rule>();
  return (
    <>
      <p>Classifique novos lançamentos automaticamente. Se mais de uma regra servir, vale a última alterada.</p>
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
        <div className="ledger-inline">
          <Button type="submit" disabled={busy}>Salvar regra</Button>
          {editing && <Button variant="subtle" disabled={busy} onClick={() => edit(undefined)}>Cancelar</Button>}
        </div>
      </form>
      {ledger.rules?.map((r) => (
        <div key={r.id} className="settings-row">
          <span><strong>{r.pattern}</strong><small>{r.category}</small></span>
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
    </>
  );
}
const labels = { existing: "Já existe", possible: "Possível duplicidade", review: "Revisar tipo", new: "Nova" };
type Preview = { status: keyof typeof labels; candidates: string[] }[];
export function Statements({ ledger, write, busy, run }: SettingsActions) {
  const instruments = ledger.instruments.filter((i) => !i.replacementId && !i.legacy);
  const [instrumentId, choose] = useState(instruments[0]?.id ?? "");
  const [data, set] = useState<{ fileName: string; digest: string; rows: StatementRow[]; preview: Preview }>();
  const [selected, select] = useState<number[]>([]);
  return (
    <>
      <p>Escolha um extrato em reais e confira cada lançamento antes de importar. Aceitamos OFX, CSV, XLSX e PDF de até 5 MB e 1.000 linhas.</p>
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
          <label className="settings-file">{data ? "Trocar extrato" : "Selecionar extrato"}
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
                  set({ ...parsed, preview, fileName: file.name });
                  select(preview.flatMap((p, i) => (p.status === "new" ? [i] : [])));
                });
            }}
          /></label>
          <details>
            <summary>Como preparar o arquivo</summary>
            <p>Use as colunas Data, Descrição e Valor com sinal. Inclua ID e Operação se houver. No XLSX, usamos a primeira planilha. O PDF precisa ter texto selecionável e valores com sinal explícito.</p>
          </details>
        </>
      ) : (
        <p>Cadastre uma conta ou cartão primeiro.</p>
      )}
      {data && (
        <>
          <div className="settings-preview">
            <h3>Prévia do extrato</h3>
            <small>{data.fileName}</small>
            <dl className="ledger-results">
              <div><dt>Entradas</dt><dd>{money(data.rows.reduce((s, r) => s + Math.max(0, r.value), 0))}</dd></div>
              <div><dt>Saídas</dt><dd>{money(data.rows.reduce((s, r) => s - Math.min(0, r.value), 0))}</dd></div>
            </dl>
            <small>{Object.entries(labels).flatMap(([status, label]) => {
              const count = data.preview.filter(row => row.status === status).length;
              return count ? [`${label} · ${count}`] : [];
            }).join(" / ")}</small>
          </div>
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
        <div className="settings-batch" key={b.id}>
          <small>{new Date(b.created).toLocaleString("pt-BR")} · {b.count} {b.count === 1 ? "linha" : "linhas"}</small>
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
    </>
  );
}
export function Preferences({ ledger, write, run, busy }: SettingsActions) {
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
    <>
      <p>Escolha quais avisos deseja receber no Controle Renda.</p>
      <div className="settings-switches">{(Object.keys(alertLabels) as AlertKey[]).map((key) => (
        <Switch
          labelPosition="left"
          size="md"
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
      ))}</div>
      <h3>Notificações neste aparelho</h3>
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
        <p>Para avisos fora do app, ative o Web Push no servidor. No iPhone, adicione o site à Tela de Início e abra pelo ícone.</p>
      )}
    </>
  );
}
