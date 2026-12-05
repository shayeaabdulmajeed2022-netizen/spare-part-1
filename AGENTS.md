# Project architecture

- Keep the shared application navigation in `AppHeader` and global visual roles in `src/styles.css`; this keeps every inventory screen consistent without changing stock, permissions, or offline behavior.
- Maintain per-attached-image embeddings in a durable vector index; explicit image searches incrementally refresh missing images under a database lease, while a material-image trigger prunes removed images. This covers all existing image write paths without coupling inventory edits to AI availability.
- Keep OCR/text ranking isolated from image-content retrieval; visual reranking uses the existing vision model and never treats client hashes or cosine distance as calibrated confidence.
- Use generated Workbox workers and the guarded PWA wrapper; bulk preparation writes verified existing table snapshots and shared page/image caches, so offline downloads preserve inventory logic and pending operations.
- Read material receipt prices through a database permission-gated RPC and keep its offline snapshot user-scoped; do not rely on card visibility as the access boundary or alter inventory/history writes.
- Reconcile HISTORY imports with live paginated rows and reuse legacy hashes; use complete document/year/item identity for corrections, otherwise exact movement content, to preserve distinct movements and all old rows.