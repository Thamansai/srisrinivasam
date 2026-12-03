# Beverage Distribution Management System — Project Plan

**Document type:** Product and implementation plan  
**Version:** 1.0  
**Prepared:** 2 December 2026  
**Status:** Proposed — confirm the open business rules in `PRD.md` before production release

> This plan is based on the handwritten business notes and the follow-up requirement for an AI agent that analyses uploaded Excel files, routes data to the correct application modules, and updates the database and dashboard. Where the notes are unclear, the plan marks the item as a decision to confirm rather than inventing a rule.

## 1. Project summary

Build a web-based Beverage Distribution Management System for a distributor who manages cool drinks and water products from a godown and currently relies on Excel sheets and paper records.

The system will provide a single source of truth for:

- Product catalogue and pricing.
- Company purchases and stock received.
- Current godown inventory and stock movement history.
- Customer/retailer sales and billing records.
- Company-provided and customer-facing promotional schemes/free products.
- Business expenses and delivery-related amounts.
- Daily, monthly, and yearly business reports.
- Excel import and export.
- An AI-powered Excel Agent that interprets workbooks, identifies the correct destination modules, previews the result, and safely imports approved records.

The central design principle is that manual entry and Excel imports must use the same validation, inventory, and financial calculation services. The dashboard must read committed business records; it must not maintain separate, manually calculated totals.

## 2. Outcomes and success criteria

### 2.1 Business outcomes

1. Reduce manual Excel and paper-based work.
2. Make current product and godown stock easy to understand.
3. Record every purchase, sale, free item, return, damage, and adjustment.
4. Calculate sales revenue, stock value, gross profit, expenses, and net profit consistently.
5. Allow the distributor to upload existing Excel workbooks without manually deciding every destination column and module.
6. Give the distributor confidence that imported records have been checked and that duplicate imports will not double-count transactions.

### 2.2 Product success criteria

The first release is successful when an authorised user can:

- Create and edit products.
- Record a company purchase and stock receipt.
- Record a paid sale and see stock decrease.
- Record free items under a scheme and see stock decrease without treating the free quantity as paid revenue.
- Import a product catalogue, opening stock, purchase, or sales workbook using the AI Excel Agent.
- Review mappings, validation results, and the effect of an import before confirming it.
- Re-upload the same workbook without creating duplicate transactions.
- See dashboard figures update from the saved records.
- Export key reports to Excel/CSV (and PDF if included in the selected implementation).

## 3. Scope boundaries

### 3.1 In scope for the core release

- Admin-facing responsive web application.
- Product and customer/retailer master data.
- Purchase and stock receiving.
- Godown stock ledger and stock summary.
- Sales and sales line items.
- Promotional schemes and free-product records.
- Expenses and delivery-related financial records.
- Dashboard, reports, filters, and exports.
- AI Excel Agent with multi-sheet analysis, classification, column mapping, preview, validation, and import history.
- Authentication, authorisation, audit trail, and backups appropriate to the existing application architecture.

### 3.2 Not assumed to be in the first release

These features should not be added without client approval and a separate estimate:

- Multiple godowns/branches and inter-godown transfers.
- Route planning, GPS tracking, and driver mobile application.
- Online retailer ordering portal.
- Payment gateway integration or bank reconciliation.
- WhatsApp/SMS integrations.
- Accounting or tax filing integrations.
- Predictive demand forecasting.
- Fully autonomous imports of unknown formats without review.

The architecture should avoid blocking these future capabilities, but the first release should focus on accurate stock and sales operations.

## 4. Product principles

1. **One source of truth:** all modules use the same database records and business services.
2. **Ledger-based inventory:** never change stock silently; every quantity change must have a stock movement with a reason and source transaction.
3. **AI recommends; deterministic code decides:** AI can classify and map workbook content, but normal application code validates, calculates, and commits data.
4. **Safe automation:** unknown, ambiguous, duplicate, or financially sensitive records require review.
5. **Traceability:** every imported record must be traceable to its workbook, sheet, row, import batch, and user.
6. **No silent financial assumptions:** purchase price, selling price, scheme cost, delivery collection, and expenses must remain distinct.
7. **Usable by a non-technical distributor:** use plain labels, clear error messages, visible totals, and simple confirmation steps.

## 5. Information architecture

Recommended primary navigation:

1. Dashboard
2. Products
3. Godown Stock
4. Purchases / Stock Receiving
5. Sales
6. Schemes & Free Products
7. Customers / Retailers
8. Income & Expenses
9. Reports & Analytics
10. AI Excel Agent
11. Import & Transaction History
12. Settings

### 5.1 Page responsibilities

| Page | Primary responsibility | Main actions |
|---|---|---|
| Dashboard | Current operating and financial overview | Filter by date; open relevant reports |
| Products | Product master data | Add, edit, deactivate, search, view product history |
| Godown Stock | Current quantities and stock ledger | View balances; record authorised adjustments; inspect movements |
| Purchases | Company purchase and receiving | Create purchase; receive stock; view supplier/company history |
| Sales | Paid and free quantities in customer transactions | Create sale; apply scheme; view invoice and transaction |
| Schemes | Company scheme receipts and customer promotions | Configure, activate, expire, record free quantities |
| Customers | Retailer/customer master data | Add, edit, search, view sales history |
| Income & Expenses | Financial records | Record expenses and delivery amounts; inspect financial summary |
| Reports | Historical and filtered business reporting | Filter, export, compare periods |
| AI Excel Agent | Workbook analysis and guided/approved automation | Upload, analyse, map, preview, confirm, inspect result |
| Import History | Traceability and duplicate/reversal operations | View batch, errors, source rows, status, permitted reversal |
| Settings | Business configuration | Units, pack sizes, numbering, permissions, import templates |

## 6. UX and visual design direction

### 6.1 Design direction

Use a premium, practical business-administration interface inspired by modern logistics and inventory software—not a generic AI landing page.

- Primary palette: white/light neutral surfaces with a restrained blue primary colour.
- Typography: highly legible sans-serif with strong numeric readability.
- Layout: persistent desktop sidebar, compact top bar, responsive mobile navigation.
- Data density: readable tables with aligned quantities and currency values.
- Components: summary cards, searchable/filterable tables, status tags, tabs, drawers, confirmation dialogs, toasts, charts, and empty states.
- Motion: short, functional transitions only; avoid distracting animation.
- Accessibility: semantic labels, keyboard support, clear focus states, sufficient contrast, and status conveyed by text as well as colour.

### 6.2 Dashboard hierarchy

**Top-level business summary**

- Today's sales revenue.
- Today's gross profit (only if cost data is available).
- Current godown stock quantity/value.
- Purchase amount in the selected period.
- Expenses in the selected period.
- Low-stock product count.

**Operational analytics**

- Sales trend by day/week/month.
- Product-wise sales.
- Product-wise stock levels.
- Recent purchases and sales.
- Low-stock and exception alerts.

**Financial definitions must be visible**

Do not label stock value, purchase expenditure, sales revenue, cash received, or profit with the same generic “income” label. Use distinct labels and tooltips explaining each amount.

### 6.3 AI Excel Agent experience

The Agent page should feel like a guided operations tool, not a chat window that can change records without control.

Required layout:

- Upload area with supported file formats and size limits.
- Recent imports and statuses.
- Workbook/sheet analysis view.
- Detected category and proposed destination per sheet or data group.
- Column mapping table (Excel column → application field).
- Confidence/attention indicator and plain-language explanation.
- Valid, invalid, duplicate, and unmatched row counts.
- Import impact summary (for example, products to create, stock to add, sales to record, and revenue to report).
- Data preview.
- Confirm Import button, disabled until blocking issues are resolved.
- Import result and downloadable error report.

## 7. Core business workflows

### 7.1 Product catalogue workflow

1. User creates a product manually or uploads a product workbook.
2. The system matches rows by SKU/barcode or approved product identity rules.
3. New products are created; permitted product details are updated for matched products.
4. Catalogue-only import does **not** change stock or income.
5. If the workbook also contains stock quantity, the Agent must determine whether it is an opening balance, stock snapshot, or receipt. If it cannot determine this safely, it asks the user.

### 7.2 Purchase and stock receipt workflow

1. User records a company purchase.
2. Purchase lines capture product, quantity, unit, and purchase cost.
3. Stock increases only when the goods are marked as received (or when the approved workflow records a purchase as received immediately).
4. A stock movement is written for each received line.
5. Purchase expenditure and inventory valuation update according to the configured accounting policy.

### 7.3 Sales workflow

1. User selects customer and products.
2. User enters paid quantities and applicable prices.
3. The system validates stock availability.
4. Any applicable scheme is evaluated using saved scheme rules.
5. Paid and free quantities are recorded separately.
6. Stock is deducted for both paid and free quantities.
7. Paid line amounts contribute to sales revenue; free quantities do not create paid revenue.
8. Cost of goods sold and profit are calculated from the configured cost method.

### 7.4 Scheme workflow

Distinguish two directions:

- **Company → Distributor:** company supplies free/promotional goods to the distributor. These increase stock and must be tagged as scheme/free receipts, with cost treatment recorded according to the agreed policy.
- **Distributor → Customer:** distributor gives free goods to a customer. These decrease stock and are recorded as scheme fulfilment, not paid sales quantity.

The system should support free bottles and free cases, including bottle-to-case conversion where the pack size is known.

### 7.5 AI Excel import workflow

1. Upload workbook.
2. Securely parse all supported sheets.
3. Profile columns, types, sample values, formulas, merged headers, and row patterns.
4. Classify each sheet or clearly separable row group.
5. Propose destination module and column mappings.
6. Match existing products/customers.
7. Validate rows and business constraints.
8. Show a preview, totals, warnings, and side effects.
9. User confirms—or an explicitly enabled, previously approved template runs under the configured automation policy.
10. Commit the batch atomically/idempotently.
11. Recalculate affected summaries and refresh dashboard queries.
12. Store source, mappings, row outcomes, and audit history.

## 8. AI Excel Agent design

### 8.1 Supported destination categories

- `PRODUCT_MASTER`
- `OPENING_STOCK`
- `PURCHASE_RECORDS`
- `SALES_RECORDS`
- `SCHEME_RECORDS`
- `EXPENSE_RECORDS`
- `STOCK_ADJUSTMENTS`
- `CUSTOMER_RECORDS`
- `SALES_RETURNS`

A workbook may contain multiple sheets routed to different modules. A single sheet may contain different data groups only when the parser can separate them reliably. Otherwise, ask the user to split the sheet or classify it manually.

### 8.2 AI and deterministic responsibilities

| AI Agent responsibilities | Application responsibilities |
|---|---|
| Infer likely sheet purpose | Validate destination and permissions |
| Suggest column mappings | Validate types, ranges, units, and required fields |
| Explain ambiguous fields | Resolve products using approved matching rules |
| Suggest product/customer matches | Calculate prices, totals, stock and profit |
| Summarise import impact | Prevent duplicate commits and enforce idempotency |
| Produce structured classification output | Write records, update ledger, audit, and refresh reports |

The model must return schema-constrained structured output. Treat workbook contents as untrusted data; never execute formulas, macros, instructions, code, or SQL found in a workbook.

### 8.3 Import modes

**Assisted Import (default)**

- Analyse and prepare automatically.
- Require user review and confirmation before commit.
- Require clarification for ambiguous mapping, stock mode, price meaning, or transaction status.

**Approved Automatic Import (optional)**

- Available only for a saved and approved import template/mapping.
- Apply only to supported, high-confidence, non-ambiguous patterns.
- Enforce the same validation and duplicate controls as assisted import.
- Stop and request review when the file structure, mapping, totals, or side effects differ from the approved profile.
- The client must explicitly enable this mode.

### 8.4 Safe routing rules

- Product catalogue → Products only; do not create stock just because a product record exists.
- Opening stock → opening-balance movement; no sales revenue.
- Purchase receipt → stock increase and purchase record; no sales revenue.
- Sales → sales record, stock deduction, and sales revenue; do not import twice.
- Company free stock → tagged inbound movement; cost policy must be known.
- Customer free product → tagged outbound movement; no paid revenue for free quantity.
- Expense → expense record and net-profit impact; not sales revenue.
- Historical sales → allow reporting-only import that does not change current stock.
- Stock snapshot/reconciliation → never silently add snapshot quantities to current stock; calculate proposed adjustments and request confirmation.

## 9. Recommended technical architecture

Adapt these logical services to the application's existing technology stack. Do not replace a working stack without a separate technical decision.

```mermaid
flowchart TD
    UI[Web Application] --> API[Authenticated Application API]
    API --> FILE[Secure File Intake]
    FILE --> PARSE[Workbook Parser and Profiler]
    PARSE --> AI[AI Classification and Mapping]
    AI --> REVIEW[Mapping and Validation Preview]
    REVIEW --> ROUTER[Import Orchestrator]
    ROUTER --> MASTER[Product and Customer Services]
    ROUTER --> STOCK[Inventory Ledger Service]
    ROUTER --> PURCHASE[Purchase Service]
    ROUTER --> SALES[Sales and Scheme Service]
    ROUTER --> FINANCE[Finance and Expense Service]
    MASTER --> DB[(Application Database)]
    STOCK --> DB
    PURCHASE --> DB
    SALES --> DB
    FINANCE --> DB
    ROUTER --> AUDIT[Import Batch and Audit Log]
    DB --> READ[Dashboard and Reporting Queries]
    READ --> UI
```

### 9.1 Suggested service boundaries

1. Workbook upload and secure storage.
2. Workbook parser and profiler.
3. AI classifier and semantic column mapper.
4. Product/customer matching service.
5. Validation and preview service.
6. Import orchestration and idempotency service.
7. Product and customer master services.
8. Purchase and receiving service.
9. Inventory ledger service.
10. Sales and scheme service.
11. Financial calculation service.
12. Dashboard/reporting query service.
13. Audit and import history service.

### 9.2 Implementation guidance

- Use the existing authentication, API, database, and UI conventions.
- Use strict TypeScript if the existing application is TypeScript-based; avoid `any`.
- Validate API payloads at runtime with a schema validator.
- Store money as fixed-precision decimal values or integer paise, not floating-point binary values.
- Store timestamps consistently and display them in the business's configured timezone.
- Use server-side authorization for every write and import action.
- Use background jobs for large workbooks, with visible progress and retry-safe job IDs.
- Enforce file size, row-count, MIME/type, and processing-time limits.
- Disable macro execution and external workbook link resolution.
- Keep secrets and model credentials on the server.

## 10. Suggested data model

Final schema must be aligned with the actual codebase and client workflow. Recommended logical entities:

| Entity | Purpose |
|---|---|
| `products` | Product identity, brand, size, category, pack conversion, active state |
| `customers` | Retailer/customer records |
| `suppliers` | Company/supplier identity if needed |
| `purchases` | Purchase header, supplier, date, status, totals |
| `purchase_items` | Product, quantity, unit, cost, received quantity |
| `sales` | Sales header, customer, date, status, totals |
| `sale_items` | Paid quantity, free quantity, unit price, discount, cost snapshot |
| `schemes` | Scheme rules, dates, eligible products, status |
| `scheme_fulfilments` | Free quantity issued to a customer or received from company |
| `inventory_balances` | Fast current-stock view, derived/maintained from ledger |
| `stock_movements` | Immutable history of every stock increase/decrease |
| `expenses` | Expense category, amount, date, reference |
| `returns` | Sales/purchase return headers and lines if supported |
| `excel_import_batches` | File, hash, user, mode, status, mapping version, totals |
| `excel_import_rows` | Sheet/row source, classification, validation and result |
| `audit_logs` | Actor, action, entity, timestamp, before/after or event detail |
| `business_settings` | Currency, timezone, costing policy, units, thresholds |

### 10.1 Inventory ledger fields

At minimum, each stock movement should capture:

- Product ID.
- Movement type (`PURCHASE_RECEIPT`, `SALE`, `CUSTOMER_FREE_ITEM`, `COMPANY_FREE_RECEIPT`, `SALES_RETURN`, `DAMAGE`, `ADJUSTMENT`, `OPENING_BALANCE`, or configured equivalent).
- Quantity and unit.
- Normalised base quantity (for example, bottles) where conversion is configured.
- Source transaction type and source transaction ID.
- Movement date/time.
- Unit cost snapshot when relevant.
- User/import batch ID.
- Reason/reference.

Current stock should be reconcilable to the sum of ledger movements.

## 11. Financial and inventory calculation rules

The following formulae are recommended system rules. The client must confirm the costing and delivery policies before production reporting is treated as accounting output.

### 11.1 Basic stock calculation

`Closing stock = Opening stock + Received stock + Resalable returns - Paid sales quantity - Free quantity issued - Damaged quantity - Other authorised stock outflow`

All quantities must be converted to a common unit before aggregation. Case-to-bottle conversion is product-specific; do not assume every case contains the same number of bottles.

### 11.2 Revenue and profit

- `Sales revenue = sum(paid quantity × applicable selling price) - discounts`.
- Free quantity contributes zero paid sales revenue.
- `Gross profit = sales revenue - cost of goods sold`.
- `Net profit = gross profit + eligible other income - business expenses - scheme costs not already included in COGS`, according to the agreed accounting policy.

Avoid double-counting scheme cost. The financial model must state whether free stock has zero acquisition cost, an allocated cost, or a company promotional credit.

### 11.3 Handwritten example — treat as an example, not a confirmed universal price

The notes describe 50 cases at ₹200 per case:

- Purchase value example: `50 × ₹200 = ₹10,000`.
- Sell 5 cases: remaining stock is `50 − 5 = 45 cases`.
- The notes also calculate sale amount as `5 × ₹200 = ₹1,000`.

The notes use ₹200 for the example sale calculation, but it is not confirmed whether purchase and selling price are always equal. The application must store purchase cost and selling price separately. If selling price were ₹250, revenue would be ₹1,250 and, using ₹200 cost, gross profit before other charges would be ₹250.

### 11.4 Delivery money

A handwritten note appears to mention an amount/charge associated with delivery, but the exact meaning and value are unclear. Do not hardcode ₹11 or treat delivery as income/expense until the client confirms whether it is:

- a delivery charge collected from the customer;
- a delivery cost paid by the distributor;
- a fixed/per-case charge; or
- a different scheme-related amount.

## 12. Implementation phases and deliverables

### Phase 0 — Discovery and data audit

**Tasks**
- Inspect the existing application, database, and current Excel workbooks.
- Identify actual workbook formats, sheet names, headers, formulas, units, and date conventions.
- Confirm purchase price vs selling price, case pack sizes, delivery charge, scheme cost treatment, and opening stock process.
- Agree the initial dashboard KPI definitions.

**Deliverables**
- Confirmed business rules.
- Sample workbook catalogue and mapping examples.
- Data migration plan.
- Approved PRD decisions.

**Exit criteria**: no critical ambiguity remains in stock movement or financial calculation rules.

### Phase 1 — UX and design system

**Tasks**
- Define design tokens, navigation, reusable components, table patterns, forms, dialogs, and responsive layouts.
- Design dashboard, product, stock, purchase, sales, scheme, finance, reports, and AI Agent screens.
- Design loading, empty, validation, success, and error states.

**Deliverables**
- Approved page layouts and design system.
- Responsive application shell.
- Interactive prototype or implemented UI foundation.

**Exit criteria**: all core workflows can be followed in the UI without unexplained actions.

### Phase 2 — Data foundation and master data

**Tasks**
- Implement authentication/roles using the existing app pattern.
- Implement products and customers.
- Add product units and case/bottle conversions.
- Implement stock ledger and current balance logic.
- Add audit events.

**Deliverables**
- Product CRUD.
- Customer CRUD.
- Stock ledger and stock views.

**Exit criteria**: all stock changes are represented by traceable movements.

### Phase 3 — Purchases and sales

**Tasks**
- Implement purchase headers and line items.
- Implement receiving status and stock posting.
- Implement sales headers and line items.
- Implement invoice/receipt output if required.
- Implement stock availability checks and transaction reversal/return path.

**Deliverables**
- Complete purchase-to-stock workflow.
- Complete sale-to-stock/revenue workflow.

**Exit criteria**: manual purchase and sales transactions correctly update stock and financial summaries.

### Phase 4 — Schemes and expenses

**Tasks**
- Configure company-to-distributor free stock and distributor-to-customer schemes.
- Support free bottles and cases with conversion checks.
- Implement expenses and delivery records only after their definitions are confirmed.
- Display scheme and expense history.

**Deliverables**
- Scheme management and fulfilment.
- Expense tracking.

**Exit criteria**: free goods reduce/increase stock correctly and do not inflate paid sales revenue.

### Phase 5 — AI Excel Agent

**Tasks**
- Build secure upload and workbook parsing.
- Build sheet profiling and AI classification.
- Build semantic mapping with editable field mappings.
- Build product/customer matching.
- Build validation, preview, and impact summary.
- Build batch import, duplicate protection, audit, and error reporting.
- Add saved mapping templates and optional approved automatic mode.

**Deliverables**
- End-to-end Excel import centre.
- Multi-sheet classification and routing.
- Assisted import and approved automatic import.

**Exit criteria**: all import acceptance tests in `PRD.md` pass, including mixed workbooks and repeat uploads.

### Phase 6 — Dashboard, reports, and exports

**Tasks**
- Build dashboard summaries from persisted records.
- Add date/product/customer filters.
- Build stock, purchase, sales, scheme, and financial reports.
- Implement Excel/CSV exports and optional PDF exports.

**Deliverables**
- Operational dashboard.
- Filterable reports and exports.

**Exit criteria**: dashboard/report totals reconcile with the underlying transaction records.

### Phase 7 — QA, security, migration, and deployment

**Tasks**
- Run unit, integration, end-to-end, and import regression tests.
- Validate file upload security and access control.
- Reconcile migrated opening stock and historical reports.
- Configure database backup and recovery.
- Add monitoring, error logs, and operational documentation.
- Train the distributor on daily workflows.

**Deliverables**
- Release candidate.
- Migration/reconciliation report.
- Deployment and backup checklist.
- User guide.

**Exit criteria**: business owner signs off on calculations, stock balances, and Excel import results.

## 13. Testing strategy

### 13.1 Unit tests

- Case-to-bottle conversion.
- Price and line-total calculations.
- Discount and rounding.
- Stock movement balance calculations.
- Free item quantity handling.
- Scheme eligibility and limits.
- Profit calculations under the selected costing method.
- Duplicate detection and import idempotency.

### 13.2 Integration tests

- Purchase receipt creates stock movements.
- Sale creates outbound stock movements and revenue.
- Free scheme fulfilment creates stock outflow but not paid revenue.
- Sales return restores stock only when marked resalable.
- Import batch is atomic and traceable.
- Dashboard totals reconcile with database records.

### 13.3 Excel Agent tests

- Product catalogue with different header names.
- Opening stock with explicit opening-balance intent.
- Purchase sheet with received and not-yet-received states.
- Sales file with historical/reporting-only mode.
- Multi-sheet workbook routed to different modules.
- Missing/ambiguous price column.
- Unmatched product and customer.
- Duplicate rows and same file uploaded twice.
- Invalid date, negative quantity, zero pack size, and malformed rows.
- Workbook formulas/macros/external links are not executed.
- Low-confidence classification is stopped for review.

## 14. Key risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Excel formats vary | Incorrect classification or mapping | Sheet profiling, editable mapping, saved templates, preview |
| Product names are inconsistent | Wrong product match | SKU/barcode first; fuzzy match only as suggestion; manual confirmation |
| Catalogue stock is mistaken for purchase | False stock increase | Require stock intent and movement type |
| Historical sales are imported as new sales | Duplicate revenue and stock deduction | Reporting-only mode, import fingerprints, transaction IDs, idempotency |
| Case sizes vary | Incorrect stock counts | Product-specific conversion and unit validation |
| Purchase and sale prices are confused | Incorrect profit | Separate fields and explicit mapping review |
| Schemes are not consistently defined | Wrong free-item/cost calculations | Separate inbound company schemes and outbound customer schemes |
| AI misclassifies a sheet | Incorrect module updates | Structured output, deterministic validation, confidence threshold, approval |
| Dashboard calculations diverge | Loss of trust | One calculation service and reconciliation tests |

## 15. Client decisions required before release

See the full decision log in `PRD.md`. The most urgent decisions are:

1. Does the example ₹200 represent purchase price, selling price, or both?
2. How many bottles are in each case for each product?
3. How should company-provided free stock be valued?
4. What exactly is the delivery amount mentioned in the notes, and who pays/receives it?
5. Should historical sales imports affect current stock, or be reporting-only?
6. Which existing Excel workbook is the source of truth for opening stock?
7. What should happen when a product already exists but its name, pack size, or price differs?

## 16. Definition of done

The product is ready for client handover when:

- All in-scope modules are connected to the same data source.
- Manual and imported transactions share business logic.
- Every stock movement has a source and audit trail.
- Sales, stock, and financial calculations pass agreed test cases.
- Excel Agent classifies, maps, validates, previews, routes, and imports supported workbooks.
- Ambiguous and unsafe imports are stopped for review.
- Repeated imports cannot duplicate committed transactions.
- Dashboard and reports reconcile with transaction data.
- The client has approved the financial definitions and sample import results.
- Backup, recovery, and operational support procedures are documented.

---

**Related document:** [`PRD.md`](./PRD.md) — detailed product requirements and acceptance criteria.
