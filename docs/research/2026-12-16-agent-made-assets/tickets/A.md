# Record and register agent-made assets

Core · P1 · Complexity 3 · CLI and asset contracts

## Outcome

Extend `gm assets register` with a versioned receipt input and a game-owned registration path, with dry-run validation. Existing blob registration and older locks remain readable. Give the migrations and producers one writer for adoption. This ticket defines the contract and default. The existing rights gates remain authoritative.

## Implementation

- Own the receipt schema and fixture in `packages/contracts`, in a dedicated `asset-provenance` contract family, and the adapter in `packages/gm-cli/src/commands/assets/register.ts` plus a small sibling helper. Reuse the lock parser, SHA-based source and existing replacement and registration rules. Document the CLI in the relevant asset CLI reference and the record workflow in `skills/gm-assets`.
- The v1 receipt contains kind (generated, derivative, composition, hand-built), producing tool or skill and available version, AI status and optional model/provider evidence, prompt receipt status (`recorded`, `unavailable`, `not-applicable`), output kind and path or blob identity plus SHA-256, and each input's role (`contributing` or `reference`), stable card/game-lock ID, pinned digest and normalized card-relative member path when the input is a specific file. Include an explicit evidence state for unresolved lineage and a locator for rights evidence. Keep raw prompts on the producer side. Use game-relative paths for game files and opaque refs for private evidence.
- Project verified data into the existing lock metadata, `derived_from`, credits and rights. Write the declared licence and its source (default, explicit or inherited). Default an original-asset declaration to `MIT` if no override is specified. Rights remain unresolved until trusted evidence supports the claim. Copy established restrictions from verified inputs. Carry an unresolved state when evidence is incomplete, permitting draft intake while preventing the record from representing a cleared asset. Treat CLI and producer inputs as assertions. A trusted verifier or instance-authorised rights reviewer must verify source ownership and applicable terms before granting first-party status. B consumes that trusted grant, bound to game, output SHA, canonical record digest, operation and destination. Reuse existing verified source/commit authorities for the grant or store the review result in the authenticated instance boundary.
- Feed the registered paths through #3103's inventory command after it lands. Register vendored files as allowed by #3102 and #3103. Preserve the existing private audience and ordinary pack/file reference path. The contract can land while #3103 is in flight using the existing lock and blob primitives.

## Worked example and acceptance

An original `art/ui/token.png` receipt for an approved model-generated token has an empty verified sources array, a SHA, an opaque prompt ID and `ai_generated: true`. It registers as `MIT` with a defaulted licence and private delivery. The same bytes with a supported explicit licence retain that licence. A recolour with a verified private-only source retains those restrictions. A missing pin or an unknown material input yields an unresolved record, never a cleared origin. A non-primary file within a source card resolves through its normalized member path and pin. A metadata/path/byte mismatch fails before modification. Repeat registration of an identical receipt leaves the same state. Simulate a failed write and verify the lock does not point to absent output.

Run the contract and `assets-register` tests, including legacy lock compatibility. Use synthetic files and references.
