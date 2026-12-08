# Department workspaces
- [x] Review current user administration, live access policies, cross-table identifiers, and offline storage before changing existing electricity-department data.
- [ ] Implement complete independent department workspaces and responsible-user administration — waiting for the user's choice: empty data or a copy of electricity-department data. No department creation or data transfer has been applied.
- [ ] Verify department isolation across inventory, history, prices, visual search, imports, and offline queues after the choice is supplied.

# Complete HISTORY imports
- [x] Preserve repeated same-content movements, parse all data sheets and merged cells, report rejected rows; 33 tests passed and authenticated browser XLSX reimport/report download verified with intercepted data writes (no live test rows).
- [ ] Compare the user’s actual incomplete file — waiting for upload.

# HISTORY incremental import
- [x] Reconcile Excel imports with existing movements, preserve historical rows, and verify repeat imports and document-based corrections through authenticated XLSX imports and reload; 12 focused tests passed.

# Material card prices
- [x] Show latest-receipt unit price with independent user permission; calculation tests and authenticated desktop/mobile cards and permission catalog verified.

# Bulk offline preparation
- [x] Add permission-aware full data/image/page download with verified storage, progress, retry and cancellation.
- [x] Test runner persistence/failures and authenticated mobile/desktop controls; preview guard verified.
- [ ] Verify full download followed by offline reopening on the published release — blocked until these changes are published; preview disables service workers.

# Interface refresh
- [x] Establish shared professional color, type, controls, and navigation styles.
- [x] Adapt navigation and inventory screens to phone, tablet, and desktop widths.
- [x] Verify Arabic layout, English direction switch, dark theme, and authenticated pages.
- [ ] Translate all inventory screen content into English — the current switch changes direction and shared navigation only; remaining page copy needs a dedicated translation pass.

# Visual search
- [ ] Add durable all-image embeddings index and automatic image-change invalidation.
- [ ] Integrate visually ranked top-five results without changing text search.
- [ ] Test an existing material photo and a different photo of the same part.