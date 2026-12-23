# if-coin — Getting Started Tutorial

This guide walks you through if-coin from a **completely clean database** to your first
month of real data: workspaces, accounts, transactions, imports, budgets, recurring
bills, envelopes and the runway simulator.

The interface is in Portuguese (pt-BR); UI labels are quoted exactly as they appear on
screen, e.g. **Nova Conta**.

> **TL;DR for a clean start**
> 1. Open <http://localhost:3000>.
> 2. **Configurações** → **Criar Novo Espaço** (create your workspace).
> 3. **Contas** → **Nova Conta** (one per bank account / card / wallet, with today's balance).
> 4. **Livro-Razão (Planilha)** → add entries in the top row, via `Ctrl/⌘+K`, via
>    **Avançado / Parcelamento**, or **Importar Extrato**.
> 5. **Contas** → **Conferir Saldo** to reconcile with the bank.
> 6. **Orçamentos e Envelopes** → set monthly limits, recurring bills and envelopes.
> 7. **Projeção** → simulate your runway and save scenarios.
>
> That's it. The rest of this document explains each part in detail.

---

## Table of contents

1. [Before you start](#1-before-you-start)
2. [The mental model](#2-the-mental-model)
3. [The 15-minute setup](#3-the-15-minute-setup)
4. [Adding your transactions](#4-adding-your-transactions)
5. [Reconciling with your bank](#5-reconciling-with-your-bank)
6. [Monthly budgets](#6-monthly-budgets)
7. [Recurring bills and income](#7-recurring-bills-and-income)
8. [Virtual envelopes](#8-virtual-envelopes)
9. [Projection & runway simulator](#9-projection--runway-simulator)
10. [Workspaces, currency and delegation](#10-workspaces-currency-and-delegation)
11. [Where the data lives: backup, reset, demo data](#11-where-the-data-lives-backup-reset-demo-data)
12. [Known limits of the current version](#12-known-limits-of-the-current-version)
13. [First-month checklist](#13-first-month-checklist)

---

## 1. Before you start

### The app is already running

The full stack runs with Docker Compose:

| Service | URL / port |
| :--- | :--- |
| if-coin web app (Nginx + Vue) | <http://localhost:3000> |
| API (Fastify) | <http://localhost:3001/api/v1> |
| PostgreSQL | `localhost:5432` (Docker service `db`) |

Health check:

```bash
curl http://localhost:3000/api/v1/health
# {"status":"ok","app":"if-coin"}
```

### Starting or rebuilding the stack

```bash
docker compose up -d --build
docker compose exec backend npm run db:migrate:prod
```

- `db:migrate:prod` applies pending database migrations and is safe to re-run.
- **Do not run `db:seed:prod`** if you want a clean database. That script inserts the
  demo workspaces/accounts/rules/scenario (`Minhas Finanças`, `Apartamento`, `Venture`
  and sample data). It is optional and only for exploring the app with fake data.

### Your current database

The database has been cleaned: **no workspaces, accounts, transactions, budgets,
recurring rules or scenarios exist**. Migrations are already applied. The application
auto-creates its single local user (`user_admin`) on the first request, so there is
nothing else to set up.

When the workspace list is empty the sidebar shows **Nenhum espaço** and a
**Criar meu primeiro espaço** link that takes you to **Configurações**.

---

## 2. The mental model

if-coin is built around a small set of concepts:

| Concept | UI name | What it is |
| :--- | :--- | :--- |
| **Workspace** | Espaço de Trabalho | An isolated container for one context: personal, shared house, business. Everything (accounts, ledger, budgets, rules, scenarios) belongs to one workspace. Switch it in the sidebar or in **Configurações**. |
| **Account** | Conta | A real place where money sits: checking, savings, cash, investment or credit card. Every account has its own ledger. Creating it records an immutable `OPENING_BALANCE` entry. |
| **Ledger entry** | Lançamento | A movement in an account. Positive amount = income (`INCOME`), negative = expense (`EXPENSE`). Transfers create two linked legs. Other types: `OPENING_BALANCE`, `RECONCILIATION_ADJUSTMENT`. |
| **Status** | Compensado / Pendente / Anulado | `CLEARED` = compensated, `PENDING` = scheduled/not yet cleared, `VOID` = voided (kept in history, ignored by balances and reports). |
| **Category** | Categoria | Classification used by budgets and by the learning categorizer. Each workspace starts with ten default categories. |
| **Budget** | Orçamento Mensal | A spending cap per category for a given `YYYY-MM`. Actual spend = non-void `EXPENSE` entries of that category in that month. |
| **Recurring rule** | Conta Recorrente | A template for a fixed monthly bill or income. It is *not* a ledger entry until you press **Lançar**. |
| **Envelope** | Envelope Virtual | A virtual reserve earmarked inside an account towards a goal. It does not move money; it labels part of a real balance. |
| **Projection** | Projeção | A forward-looking simulation that combines real cash, active recurring rules and future installments, plus "what if" changes. Saved simulations are **Cenários**. |
| **Delegation** | Delegado | Explicitly exposing an account from its owner workspace to another workspace (Option A). |

Core rules worth remembering:

- **All money is stored as integer cents** — no floating point. The UI accepts Brazilian
  format (`1.500,00`) or plain decimal (`1500.00`), and negative values where relevant.
- **Nothing is hard-deleted from the ledger.** Voiding keeps the record with status
  `VOID`, removes its effect from balances, and keeps an audit trail.
- **An account's balance** is always its opening balance plus all non-void entries.
- **Every account, entry, budget, rule, envelope and scenario is scoped by workspace.**

---

## 3. The 15-minute setup

Do these steps in order. Everything else builds on them.

### Step 1 — Create your first workspace

1. Click **Configurações** in the left sidebar (or **Criar meu primeiro espaço** in the
   workspace switcher).
2. In **Criar Novo Espaço**, fill in:
   - **Nome do Espaço** — e.g. `Minhas Finanças`, `Apartamento`, `Consultoria`.
   - **Moeda** — `BRL (R$)`, `USD ($)` or `EUR (€)`.
   - **Espaço compartilhado** — tick it for shared contexts (house/business). It only
     changes the label shown in the UI; isolation is the same.
3. Click **Criar Espaço**. The new workspace becomes the active one immediately and its
   ten default categories are created automatically.

> You can switch the active workspace at any time from the sidebar selector (top-left)
> or from **Espaços Disponíveis** in **Configurações**.

### Step 2 — Create your accounts

Go to **Contas** → **Nova Conta**. The button (and the account form's submit button) is
styled with the same soft green as the **Conciliado** badge — darker on hover.

For each real account you want to track, fill in:

| Field | Notes |
| :--- | :--- |
| **Nome da Conta** | e.g. `Nubank Corrente`, `Cartão Ultravioleta`, `Carteira` |
| **Instituição** | e.g. `Nubank`, `Inter`, `XP`, `Espécie` |
| **Tipo** | `Conta Corrente` (CHECKING), `Caixinha / Poupança` (SAVINGS), `Cartão de Crédito` (CREDIT_CARD), `Investimentos` (INVESTMENT) or `Carteira (Espécie)` (CASH) |
| **Saldo Inicial** | The balance **today**, before you start recording anything. It creates the account's `OPENING_BALANCE` ledger entry. |

**Credit card specifics**

When you choose **Cartão de Crédito**, three more fields appear:

- **Limite (R$)** — the card limit (optional, used for the utilization bar).
- **Fechamento (Dia)** — closing day (1–31). Installment dates follow this day: a
  purchase made *after* closing starts on the next month's closing date.
- **Vencimento (Dia)** — due day (1–31), for reference.

Enter the card's current **outstanding balance as a negative number**, e.g.
`-2.150,00` means you owe R$ 2.150,00. The dashboard then shows that amount under
**Dívida do Cartão**, and paying the card is a transfer from the checking account to the
card (which moves the card balance up toward zero).

**How types are used**

- `CHECKING`, `SAVINGS`, `CASH` count as liquid cash.
- `CREDIT_CARD` negative balance counts as debt (a positive balance reduces debt).
- `INVESTMENT` counts in **Patrimônio Líquido** but is **not** included in the simulator's
  starting cash (the simulator uses liquid cash minus card debt).

**After creating**

- **Saldo Esperado no Razão** shows the computed ledger balance; new accounts start
  with a green **Conciliado** badge because their check date equals the opening balance.
- Use the pencil icon to edit name, institution, card limit/closing/due days and
  delegations. Type and opening balance are fixed after creation (if you need to change
  them, archive the account and create a correct one).
- Use the archive icon to soft-archive an account (it disappears from the active lists,
  history remains).
- **Conferir Saldo** opens the reconciliation panel — see
  [section 5](#5-reconciling-with-your-bank).

### Step 3 — Know your categories

Each workspace is created with these default categories:

| Kind | Categories |
| :--- | :--- |
| Expense | `Alimentação`, `Moradia`, `Casa / Móveis`, `Transporte`, `Saúde`, `Lazer`, `Educação` |
| Income | `Renda` |
| Transfer | `Investimentos`, `Transferência` |

Budgets are only available for **EXPENSE** categories; recurring rules and entries can
use whichever category fits. If you need new categories right now there is no category
manager screen: use the API (`POST /api/v1/categories` with header
`X-Workspace-Id: <workspace id>` and body `{"name":"Pets","kind":"EXPENSE"}`) — you can
find your workspace id with `curl http://localhost:3000/api/v1/workspaces`.

### Step 4 — Add your first transactions

See [section 4](#4-adding-your-transactions). The quickest path is one entry in the
**Livro-Razão (Planilha)** or a command in the top bar (`Ctrl/⌘+K`), for example
`-25,90 Padaria @corrente #alimentacao`.

### Step 5 — Confirm the balance and you're set

Open **Contas → Conferir Saldo**, type the real bank balance, and confirm. Once the
badge is **Conciliado**, your ledger matches reality and you can start using the rest
of the system with confidence.

---

## 4. Adding your transactions

Everything you record lives in **Livro-Razão (Planilha)**. There are four ways to add
data, all ending as normal ledger entries.

### 4.1 Quick command bar (`Ctrl+K` / `⌘K`)

The bar at the top of every screen is a fast keyboard command line. Press
`Ctrl+K` (Windows/Linux) or `⌘K` (macOS), type, and watch the live preview; press
`Enter` to register.

**Syntax:** `[amount][installment] <description> @<account> [#category]`

- A plain positive or negative amount is an **EXPENSE**; prefix with `+` for **INCOME**.
- `100x3` = **3 installments of R$ 100,00 each** (total R$ 300,00).
- `300/3` = **total of R$ 300,00 divided into 3 installments** (`100/3` produces
  `33,34 + 33,33 + 33,33` — the remaining cents go into the earliest installments).
- `@alias` selects the account, `#alias` the category (category is optional).
- Aliases are matched against account/category **names, institution and id**, ignoring
  accents and case. A partial word is enough if it is unambiguous; if two things match,
  the command is refused with a message asking for a more specific alias.
- Amounts use Brazilian or plain decimal notation (`125,75` or `125.75`).

Examples (adapt `@corrente`, `@cartao`, `#alimentacao` to your own names):

```text
-25,90 Padaria @corrente #alimentacao          → expense of R$ 25,90
+5500 Salário @corrente #renda                 → income of R$ 5.500,00
100x3 Cooper @cartao #alimentacao              → 3 installments of R$ 100,00 (total R$ 300,00)
300/3 Farmácia @cartao #saude                  → total R$ 300,00 split in 3
125,75 @corrente -> @xp                        → transfer from @corrente to @xp
125,75 @corrente→@xp                           → same transfer with the arrow character
```

Notes:

- The account alias is **required**. Transfers take exactly one source and one
  destination (`->` or `→`) and no category.
- The quick command cannot attach an entry status or attachment; use the ledger or the
  advanced dialog for those.
- The quick command bar is also the place where installments use the card's closing day
  from the chosen account.

### 4.2 Spreadsheet grid (inline row)

In **Livro-Razão (Planilha)**, the highlighted first row of the table is always ready for
a new entry:

| Column | What to enter |
| :--- | :--- |
| **Data** | occurrence date (`dd/mm/aaaa` picker) |
| **Conta** | account |
| **Descrição** | what it is |
| **Categoria** | optional; typing the description shows a suggestion from learned rules / local ML and auto-fills the category unless you have chosen one |
| **Parcela** | `1` for a single entry, or `3x` to split the amount into 3 installments |
| **Valor (BRL)** | **negative for expenses**, **positive for income** |
| **Status** | use the ledger row's status toggle: **Compensado** (cleared) or **Pendente** (pending) |

Press `Tab` to move forward and `Enter` to save. For an installment entry in the grid,
the amount you type is the **total** purchase amount (it is split in cents across the
installments, and dates follow the account's closing day when set).

Existing rows are editable in place (description, category, amount) by clicking the
cell, and you can toggle status or use the void button. **Anular** keeps the entry in the
history as `VOID` and reverses its effect on the account balance. Filters at the top let
you narrow by month, account, category or description; use **Mensal** /
**Parcelamentos Agrupados** to switch between the flat list and grouped installment plans.

### 4.3 Avançado / Parcelamento dialog

Click **Avançado / Parcelamento** in the ledger toolbar for a full form with three tabs:

- **Único** — one entry: account, date, description, category, amount, status
  (`Compensado`/`Pendente`), optional attachment reference (URL or local path).
- **Parcelado** — a purchase split into N installments. Enter the **total** amount and
  the number of installments (≥ 2). Each installment is created as a real ledger entry;
  the split is exact in cents (remainder on the earliest installments) and dates follow
  the card's closing day.
- **Transferência** — source account, destination account, amount, date and optional
  description. Both legs are created atomically: the source balance decreases, the
  destination increases, and net worth is unchanged.

### 4.4 Importar Extrato (bank statements)

Use **Importar Extrato** in the ledger toolbar to load a bank statement:

1. Choose the **Conta de destino** (the account the statement belongs to).
2. Optionally choose **Banco / layout do PDF** (`Detectar automaticamente`, `Nubank`,
   `Mercado Pago`, `Sicredi`). Useful when a PDF layout is ambiguous.
3. Click **Escolher arquivo** and pick a `.ofx`, `.xlsx`, `.csv` or `.pdf` file.
4. Click **Analisar extrato**. Nothing is saved yet. You get a preview table with date,
   description, value, situation (duplicates are flagged in red) and suggested category.
5. Review the rows, untick anything you don't want, adjust categories if needed, and
   click **Importar Selecionados**.

Supported layouts include Nubank statements (OFX, CSV, XLSX and PDF), Sicredi statements
(CSV and PDF), and Mercado Pago PDF statements and invoices. Duplicate protection is
built in (by import hash and external id) so importing the same file twice does not
duplicate rows. Imported entries become normal ledger entries and also feed the
category suggestion engine.

> **Important:** importing a statement does not reset your account. Set the opening
> balance so the ledger and the bank agree (or reconcile afterwards — see the next
> section). If you import an overlapping period, the duplicate detector protects you.

---

## 5. Reconciling with your bank

Go to **Contas** and use **Conferir Saldo** (or **Conferir** on a credit card).

1. The panel shows **Saldo Esperado no Razão** (computed from the ledger).
2. Type the **Saldo Real no Banco** shown by your bank app.
3. The panel shows the **Diferença (Dif)**:
   - `0,00 (Saldo exato)` → reconciled.
   - negative → `Despesa ausente` (money left the bank but is not in the ledger).
   - positive → `Depósito não lançado` (money arrived but is not in the ledger).
4. Choose an action:
   - **Confirmar Conciliado** (when diff is zero) or **Manter Sinalizado e Investigar**
     (when diff is not zero): records the check date/amount only; the ledger is untouched
     and the account card keeps showing a warning badge **Dif: …** so you remember to
     investigate.
   - **Criar Lançamento de Ajuste** (only shown when diff is not zero): creates a
     `RECONCILIATION_ADJUSTMENT` ledger entry for the difference so the ledger balance
     becomes the real bank balance. Use this when the difference is legitimate and you
     don't need to track its origin separately.

The account badge shows **Conciliado** when the last checked balance equals the current
ledger balance. Any later ledger change reopens the difference until you check again.

---

## 6. Monthly budgets

Go to **Orçamentos e Envelopes** → tab **Orçamentos Mensais**.

- Choose the **Mês de referência** (`YYYY-MM`) at the top.
- The table lists every `EXPENSE` category with:
  - **Planejado (limite)** — an editable cell. Type in Brazilian format (e.g.
    `1.500,00`) and press `Enter` or click elsewhere to save. Clear/empty leaves the
    current limit unchanged.
  - **Gasto Real** — actual spending: the sum of non-void `EXPENSE` ledger entries in
    that workspace, category and month (both Compensado and Pendente count; voided ones
    don't).
  - A progress bar and a status badge: **Sobrou R$ …** (green) or **Estourou R$ …** (red)
    when spending passes the limit. Categories without a limit show **Sem orçamento**.
- The summary cards at the top total **Planejado**, **Gasto real**, **Sobrou / Estourou**
  and how many categories have a target.
- **Copiar mês anterior** copies the previous month's limits into the selected month.
  By default it only fills categories that don't have a limit in the target month;
  tick **Sobrescrever existentes** to replace existing limits too. Copying from an empty
  previous month is harmless (nothing copied).

Budgets are isolated per workspace and month. Changing a limit or logging an expense
updates the numbers immediately (the page refreshes after each change).

---

## 7. Recurring bills and income

Go to **Orçamentos e Envelopes** → tab **Contas Recorrentes**.

### Create a rule

Click **Nova Recorrência** (requires at least one account). Fill in:

| Field | Notes |
| :--- | :--- |
| **Nome** | e.g. `Aluguel`, `Internet`, `Salário` |
| **Tipo** | `Despesa` or `Receita` |
| **Valor mensal (R$)** | positive magnitude; the sign is derived from the type |
| **Dia de vencimento** | 1–31; in shorter months (or February) it is clamped to the last day |
| **Recorrência ativa** | inactive rules stay in the list but cannot be posted |
| **Conta** | the account that will receive the ledger entry when you post |
| **Categoria (opcional)** | the list filters to the matching kind (expense/income); used by budgets and reports |

### Use a rule

- Pick the **Mês de referência**. Each card shows the monthly amount, due date and a
  badge: **PAGO** (posted for that month) or **PENDENTE** (not posted yet), plus
  **Inativa** for disabled rules.
- Click **Lançar**. This atomically creates a **real `ledger_entry`** (with the rule's
  account and category, dated on the clamped due day of the selected month) and updates
  the account balance. The badge changes to **PAGO** for that month; other months remain
  **PENDENTE**.
- Posting the same rule twice in the same month is rejected (409) — no double payment.
  The status is tracked per rule **and** per month via the ledger entry link.
- The posted expense counts in **Gasto Real** of the matching budget category/month.
- **Editar** lets you change name, type, amount, due day, account, category and active
  status. Changes affect future postings; already-posted entries are untouched.
- **Excluir** removes the rule; posted ledger entries are kept (their rule link becomes
  empty) so your history stays intact.
- If you **Anular** (void) a posted ledger entry in the ledger, that month becomes
  **PENDENTE** again and you can **Lançar** it again.

---

## 8. Virtual envelopes

Go to **Orçamentos e Envelopes** → tab **Envelopes Virtuais**.

- **Novo Envelope** — choose an account, a name (e.g. `Reserva de Emergência`), the
  **Valor Alocado** (how much of that account's real balance is reserved for this goal)
  and an optional **Meta**.
- The card shows the allocated amount, the target, a progress bar and the percentage.
- **Editar** changes the name, allocated value and target.
- Envelopes are **virtual earmarks**: they don't create ledger entries or move money.
  The account balance stays the source of truth; the envelope just tells you how that
  balance is mentally distributed.

---

## 9. Projection & runway simulator

Go to **Projeção** in the sidebar (`/projection`).

### What it does

The simulator projects your cash month by month and answers *"how many months until I
go into the red?"* — **Autonomia** — plus which month that is, and how a change
compares with the baseline.

### Controls

- **Caixa Inicial** — starting cash for the projection.
  - **Sincronizar Contas** (default on) pulls the real numbers for the active workspace:
    starting cash = `CHECKING + SAVINGS + CASH − credit card debt` (investments are not
    included), **Receita Mensal Planejada** = sum of active `INCOME` recurring rules,
    **Gasto Mensal Planejado** = sum of active `EXPENSE` recurring rules, and the real
    scheduled **Parcelas** from non-void installment `EXPENSE` ledger entries, grouped by
    month.
  - While synced, those three inputs are read-only (they show the synced values). Untick
    **Sincronizar Contas** to enter hypothetical numbers: e.g. `50.000,00` cash,
    `500,00` monthly earnings and `2.000,00` monthly spending. In hypothetical mode real
    installments are ignored (only manual table adjustments apply).
- **Receita Mensal Planejada** + delta — the second box is a monthly adjustment
  (`earningsDeltaCents`), e.g. `200,00` extra income or `-100,00` less income.
- **Gasto Mensal Planejado** + delta — the second box is extra spending every month
  (`spendingDeltaCents`), e.g. `400,00` for "Gasto +400/mês".
- **Despesa Pontual / Choque** + month — a one-time expense (`oneTimeShockCents`) applied
  only in the selected month (e.g. buying a car in `Jun 2027`).
- **Início** — first month of the projection (defaults to the current month).
- **Horizonte** — how many months to project (default 60, maximum 120). It is
  deterministic; the table and chart never loop infinitely.

### Reading the result

- **Autonomia: N Meses** — number of full months before the ending balance becomes
  negative. If the balance never goes below zero within the horizon it shows
  **Sustentável (∞)**. If starting cash is already negative, autonomy is **0 Meses**.
- **Fica no Vermelho em: Mês Ano** — the first month whose end balance is below zero
  (or "— não cruza o zero" when sustainable).
- **Delta badge vs Base** — compares the current simulation with the baseline (same
  inputs, but deltas, shock and monthly overrides neutralised). E.g. `-7 meses vs Base`
  means the scenario lasts 7 fewer months than the baseline; a positive number lasts
  longer. When one side is sustainable the badge explains that instead of showing a
  number.
- **Chart** — inline SVG trajectory of the ending balance with an area gradient and a
  red dashed R$ 0 line (no external chart library).
- **Month-by-month table** — columns: **Mês**, **Saldo Inicial**, **+Receitas**,
  **-Gasto Planejado**, **-Parcelas**, **-Simulação**, **Saldo Final**.
  - The first five columns are **editable inline**: type a new value and press `Enter`
    or click away. Editing a month writes a per-month **override** (only that month),
    and all subsequent months are recalculated immediately. Editing *Saldo Inicial* of a
    month resets where that month starts and cascades forward.
  - The first month that ends below zero is highlighted as **VERMELHO**.
  - A month with overrides shows a small **limpar** button to remove its overrides; the
    header shows how many months are adjusted and **Limpar ajustes mensais** removes them
    all.
  - Monthly overrides live only in the simulation/scenario — they never change your real
    ledger or balances.

### Walking through the classic example (SC-001)

1. Untick **Sincronizar Contas**, so the manual fields unlock.
2. Set **Caixa Inicial** `50.000,00`, **Receita Mensal Planejada** `500,00`,
   **Gasto Mensal Planejado** `2.000,00`, and the spending delta (`Gasto Mensal` second
   box) `400,00`.
3. The banner shows **Autonomia: 26 Meses**, **Fica no Vermelho em: Fev 2029**, and
   **-7 meses vs Base** (the baseline lasts 33 months). The 27th month ends at
   `-R$ 1.300,00` and is highlighted as **VERMELHO**.

### Saved scenarios

- Use the **Cenários salvos** selector in the simulator header to load a scenario
  (`Cenário atual (não salvo)` means the current values are not tied to a saved one).
- **Salvar** opens a small dialog asking for the scenario name. Saving with the name of
  an existing scenario updates it; a new name creates a new scenario. The scenario stores
  the controls, sync flag, shock and all monthly overrides (persisted in
  `month_overrides_json`).
- **Excluir** deletes the selected scenario.
- Scenarios are per workspace and per name (unique within a workspace).

---

## 10. Workspaces, currency and delegation

### Create and switch workspaces

- **Configurações → Criar Novo Espaço**: name, currency (`BRL`, `USD`, `EUR`) and the
  shared flag. A new workspace gets the ten default categories automatically.
- The sidebar selector switches the active workspace. All views reload for the new
  workspace; ledger filters reset.

### Delegation (Option A)

To let another workspace see and use an account you own:

1. Make the account's owner workspace active, go to **Contas**, and click the pencil to
   edit the account.
2. Under **Delegar transparência para outro espaço (Opção A)** tick the workspace(s) that
   should receive it and save.
3. Switch to the target workspace: the account appears with the **Delegado para este
   espaço** badge and can be used for entries there. Its balance participates in that
   workspace's dashboards and simulator context.
4. Uncheck the workspace in the same dialog to revoke the delegation.

Workspaces stay isolated otherwise: accounts, ledger entries, budgets, recurring rules,
envelopes, projection context and scenarios are all scoped by workspace.

---

## 11. Where the data lives: backup, reset, demo data

All persistent data lives in PostgreSQL (the Docker volume `if_coin_pgdata` behind the
`db` service).

### Back up

```bash
docker compose exec db pg_dump -U ifcoin -d ifcoin > ifcoin-backup-$(date +%F).sql
```

(On PowerShell use `ifcoin-backup-$(Get-Date -Format yyyy-MM-dd).sql` for the file name.)

Restore into a fresh database with `psql` or `docker compose exec -T db psql -U ifcoin -d ifcoin < backup.sql`.

### Reset to a completely clean database

This erases **all** data (workspaces, accounts, ledger, budgets, rules, scenarios) and
leaves the schema in place. The default local user is recreated on the next request.

```bash
# Inside Docker (production image)
docker compose exec backend npm run db:clean:prod

# Or from the repository on the host (uses DATABASE_URL, default localhost:5432)
npm --workspace=@ifcoin/backend run db:clean
```

After cleaning, refresh the app; the sidebar shows **Nenhum espaço** and the tutorial's
[section 3](#3-the-15-minute-setup) applies again.

### Loading demo data (optional)

```bash
docker compose exec backend npm run db:seed:prod
```

This seeds three demo workspaces (`Minhas Finanças`, `Apartamento`, `Venture`), demo
accounts, four recurring rules and a `Cenário Base` scenario. It is **not** run by
default and is not needed for real use. Running it on a database that already has your
workspaces only adds missing default categories/demo items for matching workspace names,
but avoid mixing it with real data.

### Upgrades

```bash
docker compose up -d --build
docker compose exec backend npm run db:migrate:prod
```

Migrations are forward-only and safe to rerun. Building also refreshes the frontend
bundle (including the if-coin icon).

---

## 12. Known limits of the current version

- **Single local user** — there is no login/authentication yet; the API uses a default
  local user. Don't expose this instance directly to the internet.
- **No category manager UI** — default categories exist in every workspace; adding more
  currently requires the API (`POST /api/v1/categories`).
- **No hard delete for ledger entries** — use **Anular** (void) to correct mistakes;
  accounts can be archived.
- **Inventário** in the sidebar is a placeholder for a future milestone.
- **Envelopes** can be created and edited (no delete in the current screen).
- The **simulator ignores investment balances** for starting cash; only checking,
  savings and cash minus card debt are used.
- **Data is only as good as your opening balance**: set it to the real balance on the
  day you start, then reconcile regularly.

---

## 13. First-month checklist

- [ ] Create your workspace in **Configurações** (name, currency, shared flag).
- [ ] Create each real account in **Contas** with today's balance (negative for card debt);
      set card limit, closing and due days.
- [ ] Optionally import the latest statement (**Importar Extrato**) or enter a few
      transactions to confirm everything matches the bank.
- [ ] Open **Conferir Saldo** on each account and confirm **Conciliado**.
- [ ] Set this month's spending limits in **Orçamentos Mensais**.
- [ ] Register fixed bills/income in **Contas Recorrentes** and **Lançar** this month's
      ones as they happen.
- [ ] Create your goal envelopes in **Envelopes Virtuais**.
- [ ] Open **Projeção**, leave **Sincronizar Contas** on to see your real runway, then try
      a "what if" (e.g. `+400,00` spending) and **Salvar** it as a scenario.
- [ ] From now on: add entries daily (grid, `Ctrl+K` or import), reconcile weekly, and
      review budgets + projection monthly.
