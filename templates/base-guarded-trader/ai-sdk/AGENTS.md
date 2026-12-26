# AGENTS.md — base-guarded-trader (ai-sdk)

Instructions for a coding agent working in this repository.

## Commands

- `npm ci` — install (exact pins; `@satohub/kit` comes from `vendor/`)
- `npm run typecheck`
- `npm test`
- `npm start -- --mode fixture` — the default run; no network, no key, no model API (the AI SDK's mock model from `ai/test` drives `generateText` from a script)
- `npm start -- --mode fixture --model live --model-id <provider>/<model>` — a real model through the AI SDK's default provider; needs `AI_GATEWAY_API_KEY`; never in tests or CI
- `npm run fork-check` — needs anvil on `ANVIL_RPC_URL` forked from Base at block 51800000

The kit is vendored: `@satohub/kit` 0.1.1 is installed from `vendor/`, a build of the source commit named in `vendor/README.md`. Rebuild it with `scripts/vendor-kit.sh <ref>` at the repository root; do not edit the tarball.

## `--mode sato-os` (not available)

- The service behind this hand-off is not available right now. Do not run `sato-os:attach` or `--mode sato-os`.
- Do not add a signer or an `execute` call to that code path.

## Rules

- The model reaches the chain only through the kit's tools from `satoKitTools` (`src/host.ts`). Do not add provider or other tools to the `ToolSet`, and do not strip the approval flag from `swap_prepare`, `x402_prepare` or `execute`: `generateText` must keep stopping before them.
- Every run goes through `runAgent`, which answers each `tool-approval-request` with a `tool-approval-response`. Do not turn on telemetry export.
- Tests and the fixture command never call a model API. Test SDK wiring through `buildHost`, `approvalTools` and `runAgent` with `scriptedModel` (the AI SDK's `MockLanguageModelV4`).

- Every onchain action goes through the kit (`kit.read`, `kit.prepare`, `kit.execute`). Do not call viem write methods or a signer directly.
- `execute` takes `{ intent_id }` and nothing else. Never pass other keys.
- Fixture and fork runs never call `execute`. Do not add a mainnet mode.
- Never write a private key to disk or to `.env`. Fork mode generates a throwaway key in memory; testnet uses a managed CDP wallet.
- Keep `policy.json` a valid `sato.policy/v1` file (`npm test` checks it). Loosening a cap is a user decision, not a fix for a failing run.
- A refusal is output, not an error to suppress: it prints `rule`, `limit` and `observed`.
- Action ids and input shapes live only in `src/kit-io.ts`; they mirror each action descriptor's `input_schema`.
- Fixture mode never uses the network: an unrecorded RPC call or venue request throws. Refresh recordings with `--mode fork --record` (see README), never by loosening the matcher.
- New dependencies: exact versions only, and update `sato.template.json` `template.upstream` when you pin a package listed there.
- Make no claim in code, comments or docs that this agent is audited, risk-free or makes money.

## What it does NOT do

- It never signs on mainnet, and fixture and fork runs never execute.
- The default run calls no model API; the scripted model always makes the same calls.
- The approval request makes `generateText` stop; it is not the enforcement. The policy explains; the signer enforces.
- It has not been audited and makes no claim to trade well.
