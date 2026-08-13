# Registry evidence

- `schema_registry_seed.json` contains the 38 schema-to-dataset planning mappings.
- `archive_profile_summary.json` records the evidence baseline used for sizing and
  rollout decisions.

The registry status is `planning_seed_requires_phase_1_validation`; seeding it
does not publish data. Each adapter must pass fixtures and reconciliation before
its status changes to validated.
