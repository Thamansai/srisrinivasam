# Beverage Distribution Management System - UI/UX Design

**Document type:** UX design specification  
**Version:** 1.0  
**Status:** Proposed  
**Related:** `PLAN.md`

## 1. Design Goal

Create a premium, operationally focused administration interface that helps a beverage distributor:

- Understand stock and business performance quickly.
- Complete purchases, sales, scheme fulfilments, and expenses accurately.
- Import Excel workbooks safely without giving the AI direct database-control privileges.
- Trust every displayed number through clear definitions and transaction drill-down.

The interface should feel like a modern logistics and inventory system, not a social dashboard or a generic AI chat application.

---

## 2. Experience Principles

1. **Clarity over density:** Show high-value numbers and exceptions prominently; keep supporting detail in tables or drawers.
2. **Separate paid from free:** Sales revenue, free quantity, discounts, and expenses must always use distinct labels.
3. **Preview before commit:** Purchases, sales, stock adjustments, and imports show a review state before they change records.
4. **Plain-language validation:** Errors explain the problem and the next action instead of displaying technical field names.
5. **Every quantity is traceable:** Stock balances link to movements and source transactions.
6. **Desktop first, mobile usable:** Optimise for laptop and desktop daily operations, while keeping essential actions usable on smaller screens.
7. **Status has text and colour:** Never use colour alone to communicate success, warning, error, or stock state.

---

## 3. Information Architecture

### 3.1 Primary Navigation

1. Dashboard
2. Products
3. Godown Stock
4. Purchases
5. Sales
6. Schemes
7. Customers
8. Income & Expenses
9. Reports
10. AI Excel Agent
11. Import History
12. Settings

### 3.2 Navigation Priority

Purchases and Sales should remain close to the operational centre of the application. AI Excel Agent and Import History should be separate from normal transaction entry, preventing bulk import actions from appearing as routine manual actions.

### 3.3 Application Shell

```text
+--------------------------------------------------------------------------------+
| Brand / Module Name                              Search   Notifications  User |
+------------------+-------------------------------------------------------------+
| Dashboard        | Breadcrumb / Page title                  Secondary action|
| Products         |                                                             |
| Godown Stock     | --------------------------------------------------------- |
| Purchases        |                                                             |
| Sales            | Page content                                                |
| Schemes          |                                                             |
| Customers        |                                                             |
| Income & Expenses|                                                             |
| Reports          |                                                             |
| AI Excel Agent   |                                                             |
| Import History   |                                                             |
| Settings         |                                                             |
+------------------+-------------------------------------------------------------+
```

- Fixed left sidebar on desktop.
- Collapsible icon sidebar below 1100 px.
- Slide-out navigation drawer below 768 px.
- Persistent page title and primary action in the top content header.
- Global search supports products, customers, invoices, purchase references, and import batches.

---

## 4. Visual System

### 4.1 Palette

| Token | Hex | Usage |
|---|---:|---|
| `--primary-700` | `#1D4ED8` | Primary actions and selected navigation |
| `--primary-600` | `#2563EB` | Default interactive blue |
| `--primary-50` | `#EFF6FF` | Selected and subtle active surfaces |
| `--ink-900` | `#172033` | Primary text |
| `--ink-700` | `#3D4A63` | Secondary text |
| `--ink-500` | `#667085` | Labels and helper text |
| `--surface` | `#FFFFFF` | Cards and dialogs |
| `--canvas` | `#F4F6F8` | Application background |
| `--border` | `#D9DEE7` | Dividers and field borders |
| `--success-700` | `#166534` | Successful state text |
| `--success-50` | `#F0FDF4` | Successful state surfaces |
| `--warning-700` | `#92400E` | Warning text |
| `--warning-50` | `#FFFBEB` | Warning surfaces |
| `--danger-700` | `#B42318` | Error text |
| `--danger-50` | `#FEF3F2` | Error surfaces |

The primary brand should be recognisable but restrained. Business KPIs should never depend on multiple saturated colours.

### 4.2 Typography

- Recommended fonts: Inter, IBM Plex Sans, or the existing application's equivalent.
- Page title: 24 px / 600.
- Section title: 18 px / 600.
- Card value: 28 px / 650 for desktop; 24 px for mobile.
- Table header: 12 px / 600 with uppercase or title case.
- Body: 14 px / 400.
- Table numeric values: tabular-nums and right alignment.
- Currency and quantities: strong alignment and no ambiguous abbreviations.

### 4.3 Spacing and Shape

- Base spacing unit: 4 px.
- Standard card padding: 20 px.
- Form control height: 44 px.
- Table row height: 52 px.
- Card radius: 12 px.
- Dialog radius: 16 px.
- Button radius: 8 px.
- Field radius: 8 px.
- Standard shadow: subtle only, for overlays and elevated cards.

---

## 5. Core Components

### 5.1 KPI Card

Each dashboard KPI card must include:

- Short metric label.
- Large value.
- Comparison or definition text.
- Optional drill-down link.
- Loading skeleton.
- Explicit unavailable state when source data is missing.

Do not display a comparison such as “up 12%” without also showing the compared periods.

### 5.2 Page Header

```text
[Page title]                                      [Secondary] [Primary action]
[Short description or contextual information]
[Tabs, if applicable]
```

Examples:

- Products: “Add Product”
- Purchases: “New Purchase”
- Sales: “Create Sale”
- AI Excel Agent: “Upload Workbook”

### 5.3 Tables

Tables must support:

- Search.
- Filters.
- Sortable columns.
- Pagination.
- Row selection for supported bulk operations.
- Sticky headers.
- A context menu or row actions.
- Empty, loading, and no-results states.
- Mobile card transformation for narrow screens.

Recommended monetary and quantity formatting:

- Amounts: right aligned, tabular, currency symbol, 2 decimal places.
- Quantities: unit label shown beside the value.
- Dates: “DD MMM YYYY” in list tables.
- Date and time: “DD MMM YYYY, hh:mm AM/PM” in audit views.

### 5.4 Forms

- Group fields by meaning rather than API entity structure.
- Required fields have a visible label marker and helper text.
- Inline validation appears after blur or submit.
- Validation must preserve entered values.
- Large forms use sections and a sticky action bar.
- Dialogs are for low-risk confirmation; drawers are preferred for multi-step entry and detail review.

### 5.5 Status Tags

Examples:

- Draft
- Received
- Paid
- Pending
- Active
- Expired
- Valid
- Needs review
- Blocked
- Imported
- Reversed

Tags contain text, and most include an accessible icon.

### 5.6 Empty States

Empty states include:

- A relevant icon or illustration.
- One-line explanation.
- A primary setup or create action.
- An optional sample/import action.

Example: “No sales have been recorded for this period. Create a sale or adjust the date filter.”

### 5.7 Toasts and Notifications

- Success: transaction or batch created.
- Warning: import has rows needing review.
- Error: transaction was not committed.
- Toast remains readable long enough for the user to act.
- Navigation or result links are preferred to generic “Success” messaging.

---

## 6. Dashboard UX

### 6.1 Layout

```text
+----------------+----------------+----------------+----------------+
| Today's Sales  | Gross Profit   | Stock Value    | Period Purchases|
| Revenue        | (if known)     |                 |                 |
+----------------+----------------+----------------+----------------+

+--------------------------------------+-------------------------------+
| Sales Trend                          | Low Stock / Exceptions        |
|                                   ?  | Product | Stock | Threshold   |
+--------------------------------------+-------------------------------+

+--------------------------------------+-------------------------------+
| Product-wise Sales                   | Recent Purchases and Sales    |
+--------------------------------------+-------------------------------+
```

On mobile, KPI cards become a two-column grid followed by a single-column layout.

### 6.2 Dashboard Filters

- Today
- This week
- This month
- This year
- Custom date range

The active date range appears beside the page title. Filtering must not silently change stock-balance semantics:

- Sales and purchase KPIs are period filtered.
- Stock quantity and stock value are as-at-the-selected-date or clearly labelled as current stock.

### 6.3 Required KPI Labels

Use separate labels:

- Paid Sales Revenue
- Gross Profit
- Stock Value
- Purchase Expenditure
- Business Expenses
- Customer Free Quantity
- Company Free Stock Received
- Low-Stock Product Count

Avoid labels such as “Income” for unrelated financial totals.

### 6.4 Drill-Down

Every KPI and chart category links to the matching report or transaction list. Tooltips explain the formula and any unavailable component.

Example:

“Gross profit = paid sales revenue minus the configured cost of goods sold. Free-item revenue is excluded.”

---

## 7. Transaction Entry Screens

## 7.1 Purchase and Stock Receipt

Recommended structure:

1. Header
   - Supplier/company
   - Purchase date
   - Purchase reference
   - Receipt status
2. Product Lines
   - Product search
   - Quantity
   - Unit
   - Unit purchase cost
   - Line amount
3. Review
   - Purchase subtotal
   - Existing stock impact
   - Pending receive state

Actions:

- Save Draft
- Save & Receive
- Cancel

For an immediate receive, the UI must say:

“This will add 50 cases to current godown stock.”

For a draft purchase, it must say:

“Stock will not change until this purchase is received.”

## 7.2 Sales Transaction

Recommended structure:

1. Customer
2. Product lines
3. Scheme eligibility
4. Paid/free breakdown
5. Invoice totals
6. Delivery/collection details, only after business definition is confirmed

Each sale line shows:

- Paid quantity
- Free quantity
- Unit price
- Discount
- Paid line amount
- Post-sale stock preview
- Stock availability warning

Before submitting:

```text
Paid quantity: 5 cases
Free quantity: 1 case
Paid sales revenue: ₹1,250
Stock outflow: 6 cases
Expected stock remaining: 44 cases
```

The Submit Sale confirmation must prevent accidental duplicate submission.

## 7.3 Scheme Fulfilment

The user must choose the scheme direction:

- Company → Distributor
- Distributor → Customer

Company receipts show:

- Company/supplier
- Received free quantity
- Original scheme reference
- Stock movement preview
- Cost treatment if configured

Customer fulfilments show:

- Customer
- Sale or standalone fulfilment
- Eligible paid quantity
- Free quantity
- A stock preview
- “No paid revenue” label

## 7.4 Stock Adjustment

Stock adjustments should require:

- Product
- Adjustment direction
- Quantity
- Unit
- Reason
- Reference note

Never present an adjustment as a positive or negative plain number without reason and preview.

---

## 8. AI Excel Agent UX

The Agent is a guided import workflow, not an open-ended chat.

### 8.1 Page Structure

```text
+------------------------------------------------------+----------------------+
| Upload / Workbook                  Recent Batches   | Import guidance      |
|                                                      |                      |
| Analysis steps                                       |                      |
| 1 Upload  2 Analyse  3 Map  4 Preview  5 Import       |                      |
+------------------------------------------------------+----------------------+
```

Desktop uses a left content pane and narrow right guidance rail. Mobile uses sequential, full-width sections.

### 8.2 Progress Steps

1. Upload
2. Analyse workbook
3. Review mappings
4. Validate rows
5. Review impact
6. Confirm import
7. Import result

Only the current and completed steps are interactive. A user cannot jump to commit with unresolved blocking validation.

### 8.3 Upload State

Show:

- Supported formats: `.xlsx`, `.xls`, `.csv`
- Maximum file size.
- Maximum row count.
- Duplicate protection statement.
- “Workbook contents are read only; they are never executed.”

The upload action is drag-and-drop and button based.

### 8.4 Analysis State

For each sheet show:

- Sheet name.
- Estimated row count.
- Detected category.
- Confidence.
- Matched headers.
- Warning count.
- Selected or ignored state.

Example category result:

| Sheet | Detected destination | Confidence | Attention |
|---|---|---|---|
| Product List | Products | High | 2 unmatched names |
| Opening Qty | Opening Stock | Medium | Confirm movement type |
| Sales 2025 | Sales Records | High | 3 duplicate rows |

### 8.5 Mapping State

The mapping interface is a table:

| Excel column | Preview value | Application field | Status |

Include:

- Editable field mapping.
- Unmapped/excluded column indicator.
- Required-field marker.
- Plain-language explanation for AI suggestions.
- Confidence badge.
- “Ignore column” option.

Missing required mappings block confirmation.

### 8.6 Validation Summary

Show:

- Valid rows.
- Invalid rows.
- Duplicate rows.
- Unmatched products/customers.
- Rows that require manual selection.

Filters allow the user to view rows by status.

The row review table must show:

- Source sheet.
- Source row number.
- Source values.
- Detected type.
- Validation message.
- Proposed product/customer match.
- Resolution action.

### 8.7 Import Impact Preview

The impact card separates proposed effects:

| Effect | Count / Amount |
|---|---|
| Products to create | 12 |
| Existing products to update | 4 |
| Stock movements to add | 150 |
| Purchase records to create | 8 |
| Paid sales to create | 42 |
| Sales revenue to report | ₹1,82,000 |
| Expenses to create | 3 |

Historical sales must explicitly show whether they are reporting-only or will affect current stock.

### 8.8 Confirmation Dialog

The confirm dialog must restate:

- Workbook name and hash.
- Detected destination modules.
- Row counts.
- Impact summary.
- Import mode.
- Warning that resolved duplicates will be skipped.
- Explicit “Confirm and Import” action.

The primary button remains disabled for blocking validation errors.

### 8.9 Import Result

Show:

- Imported count.
- Skipped duplicate count.
- Rejected count.
- Warning count.
- Batch ID.
- Downloadable error report.
- Links to affected modules.

The committed state must clearly link to Import History and not permit the user to assume a failed batch is complete.

---

## 9. Data and Detail Views

### 9.1 Stock Detail

The stock detail screen contains:

- Current quantity and base unit.
- Stock value.
- Low-stock threshold.
- Recent movements.
- Inbound and outbound quantities for the selected period.
- Movement source link.
- Product pack conversion.

The stock movement table uses direction icons and text:

- Added
- Removed
- Adjustment
- Opening balance

### 9.2 Purchase Detail

Show:

- Purchase header and status.
- Supplier.
- Line items.
- Received quantity.
- Purchase subtotal.
- Stock movements created.
- Audit history.

### 9.3 Sale Detail

Show:

- Customer.
- Invoice number.
- Paid and free quantities.
- Applied scheme.
- Paid revenue.
- Discount.
- Stock movements.
- Invoice or receipt action.

### 9.4 Import Batch Detail

Show:

- File and import hash.
- Mapping/template version.
- Sheet classification.
- Row outcomes.
- Commit status.
- Reversal status when supported.
- Source and audit trail.

---

## 10. Responsive Behaviour

| Width | Layout |
|---|---|
| ≥ 1440 px | Full sidebar, 4 KPI cards, 2-column dashboard |
| 1100–1439 px | Full or compact sidebar, 3 or 4 KPI cards |
| 768–1099 px | Icon/sidebar collapsed, 2 KPI cards, stacked analytics |
| < 768 px | Drawer navigation, 2 KPI cards, scrollable or card-based tables |

Mobile requirements:

- Primary create action in a persistent bottom bar or visible page header.
- Line-entry fields remain in a single-column form.
- Tables transform into key-value cards.
- Sticky review totals remain visible during purchase/sale entry.
- AI import uses a vertical stepper and no horizontal table scrolling where avoidable.

---

## 11. Interaction and Motion

- Use 120–180 ms transitions for menus and drawers.
- Use 200 ms maximum for panel transitions.
- Skeleton loaders should match final card/table layout.
- Do not animate number values in ways that make financial totals difficult to read.
- Keep destructive actions behind confirmation.
- Preserve scroll position and form values after validation failure.

---

## 12. Accessibility

- Minimum text contrast: WCAG AA.
- All icon-only buttons require accessible labels and tooltips.
- Fields require visible labels, not placeholder-only labels.
- Keyboard users can access navigation, filters, table actions, drawers, dialogs, and import mappings.
- Focus state must be a visible 2 px ring with sufficient contrast.
- Dialogs and drawers trap focus and restore it when closed.
- Status never relies on colour alone.
- Tables use semantic headers and accessible row labels.
- Charts include text summaries and data tables.
- Validation messages are announced to assistive technology.

---

## 13. Loading, Empty, Warning, and Error States

### Loading

- Use page-specific skeleton cards and tables.
- Show an operation name for imports and exports.
- Never show a false zero while data is loading.

### Empty

- Explain why the list is empty.
- Provide the next action.
- Include an import option if appropriate.

### Warning

- Show the unresolved issue and impact.
- Allow the user to review affected rows.
- Keep the primary commit action disabled or labelled clearly.

### Error

- State whether the transaction was committed.
- Provide retry or return action.
- Preserve source workbook and batch context.
- Avoid technical database or model error text.

---

## 14. Key Confirmation Patterns

Use confirmation for:

- Submit sale.
- Mark purchase received.
- Reverse an imported batch.
- Reverse or adjust a transaction.
- Stock adjustment.
- Deactivate a product or customer.
- Delete a draft.
- Confirm an import with warnings.

Confirmation copy must describe the effect:

> “This sale will record ₹12,500 paid sales revenue and remove 7 cases from stock.”

Avoid generic copy such as “Are you sure?”

---

## 15. Screen Acceptance Checklist

A screen is complete when it includes:

- Clear page purpose and primary action.
- Search, filtering, sorting, and pagination where needed.
- Loading and empty states.
- Inline and summary validation.
- Mobile layout.
- Keyboard and screen-reader support.
- Source and audit drill-down.
- Separate paid revenue/free quantity/expense labels.
- Explicit preview before commit.
- Success feedback with relevant destination link.

---

## 16. UI Component Library Priorities

Build reusable components in this order:

1. Application shell and navigation.
2. Page header.
3. KPI card.
4. Form controls and validation.
5. Data table and mobile table cards.
6. Status tag.
7. Confirmation dialog.
8. Detail drawer.
9. Import stepper.
10. Column mapping table.
11. Row validation table.
12. File upload control.
13. Toast.
14. Empty/loading/error states.

Shared components must not contain business calculations. All calculations and stock effects must come from application services.

---

## 17. Open UI Decisions

The following require client confirmation before final visual specification:

1. Delivery amount should be displayed as:
   - charge collected,
   - company cost,
   - or not shown.
2. Historical sale imports should be reporting-only or stock-affecting.
3. Invoice should include GST/tax fields or remain a simple distributor invoice.
4. Stock value uses weighted cost, moving cost, or another agreed cost method.
5. Whether negative stock is blocked or allowed as an authorised adjustment.
6. Whether mobile entry is required for all core operations or only viewing/review.

These decisions must not be guessed in the visual design.
