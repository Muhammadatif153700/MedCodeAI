# Future training data

No dataset is included or generated in this phase. Use only approved synthetic or de-identified training inputs. Keep generated files local. Never place secrets, medical records or unapproved data here.

The coding corpus under `backend/data/kan5` lacks claim adjudication outcomes. It cannot train a denial predictor. Before training, document source, schema, labels, generation seed, class counts, checksums and limitations. Keep related scenarios in one split and exclude outcomes, post-submission events and target-derived fields from features.
