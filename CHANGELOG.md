# Changelog

## 0.2.0

- New **Automation** resource: **Run** starts one run of a confirmed Minds automation through its signed external trigger (HMAC-SHA256, idempotency key, URL, text or file item), within the limits confirmed in Minds. **Get Runs** reads its run history. The Minds API credential gets an optional, encrypted **Automation Signing Secret**.

## 0.1.3

- Package description and keywords describe Minds as audience simulation for product and marketing teams. No functional change.

## 0.1.0 (unreleased)

- Initial five-operation Minds Study node using the canonical Studies and Audiences API.
- Importable workflows and API-contract regression checks.
- GitHub Actions publishing with provenance and npm trusted publishing support.
- Repeatable clean builds, including the prepublication verification pass.
- Bearer API-key credential with a live connection test.
- Bounded create, list, read, plan-preview, and summary workflows.
