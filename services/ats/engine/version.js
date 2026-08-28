// Engine version — bump whenever scoring changes so cached reports stay reproducible.
export const ENGINE_VERSION = '3.2.0.0'
export const ENGINE_NAME = 'JobHunter Resume Intelligence Engine'
export const ENGINE_CHANGELOG = [
  { version: '3.2.0.0', date: '2026-08-28', changes: 'Phase 5 (ATS precision): required-vs-preferred skill weighting (fixed a JD hint-extraction bug that made this dead code); tiered skill gap classification (matched-strong / matched-weak / transferable / genuinely-missing) replacing the flat present/absent boolean; new Responsibilities Match and Seniority Alignment analyzers (previously nonexistent / buried inside Experience); real industry classification (10 broad industry vocabularies) replacing the old duplicate-of-keyword-overlap analyzer; narrator LLM call now routed through the ATS_REASONING task-routing operation with usage/cost tracking (was previously invisible to it). 15 scores total (was 13).' },
  { version: '3.1.2.0', date: '2026-06-01', changes: 'Deterministic multi-analyzer engine; LLM restricted to narrative synthesis; SHA-256 content cache; 14 scores + 8 section analyzers + explainable recommendations.' },
]
