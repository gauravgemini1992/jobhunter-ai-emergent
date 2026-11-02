// Interview Intelligence Rebuild (Part C, Sept 2026) — Competency Matrix.
//
// Governing directive: "competency" must stop being a freeform string.
// ROLE/FUNCTION -> ROLE FAMILY -> INTERVIEW TYPE -> COMPETENCY SET ->
// QUESTION -> ANSWER -> EVIDENCE -> FOLLOW-UP. This module is the
// ROLE FAMILY -> INTERVIEW TYPE -> COMPETENCY SET layer: a real, generalized
// taxonomy, built on top of role-profile.js's existing ROLE_FAMILIES rather
// than a closed registry of Gaurav's own titles. An unrecognized role family
// never fails to resolve — it degrades to a genuinely generic competency set
// (GENERIC_FAMILY_LABEL), exactly matching role-profile.js's own
// never-fails-for-an-unrecognized-title discipline.
//
// GROUND TRUTH THIS BUILDS ON (read from the live product before writing a
// single line here, per "extend rather than unnecessarily replace"):
//   - services/interview/interview.service.js already defines and exports
//     QUESTION_TYPES = ['technical', 'behavioral', 'hr', 'scenario'] and
//     already uses exactly this 4-way split for every live session (a
//     session's `type` is one of these 4, set once at startSession()). This
//     module reuses that SAME 4-way vocabulary (INTERVIEW_QUESTION_TYPES
//     below) rather than inventing a parallel one. It is inlined as a
//     literal, not imported from interview.service.js, because that file
//     pulls in `@/services/ai/ai.service` and friends -- importing it here
//     would break this module's plain-`node` testability the same way
//     importing config.js's DIFFICULTY_LEVELS would have broken
//     interviewer-persona.js (see that file's own header for the precedent).
//   - services/interview/question-bank.js + its QUESTION_CATEGORIES (11
//     categories: technical/hr/behavioral/leadership/domain/scenario/
//     system_design/problem_solving/communication/role_specific/follow_up)
//     is a DIFFERENT, older taxonomy belonging to the DORMANT
//     intelligence.service.js engine -- confirmed by interview.service.js's
//     own Round 25 comment: "none of which has any client consumer today,
//     verified by a repo-wide search." Deliberately NOT reconciled with here:
//     that dormant taxonomy already mixes topic (technical/hr/domain),
//     question FORM (behavioral/scenario), and competency label
//     (leadership/communication/problem_solving) inconsistently -- e.g. its
//     own `problem_solving` bank entries are scenario-shaped
//     ("You are given a legacy codebase...") and its `communication` entries
//     are also scenario-shaped ("You have five minutes with the CEO...").
//     Retrofitting this module onto that inconsistent, unused taxonomy would
//     import its drift rather than fix drift. Left untouched, not deleted.
//
// Zero `@/`-aliased imports, zero AI calls, pure and synchronous --
// smoke-testable with plain `node`
// (scripts/smoke-test-competency-matrix.mjs).
import { ROLE_FAMILIES } from './role-profile.js'

// Mirrors interview.service.js's own QUESTION_TYPES literally (see header).
export const INTERVIEW_QUESTION_TYPES = ['technical', 'behavioral', 'hr', 'scenario']

// Mirrors role-profile.js's resolveRoleFamily() fallback label exactly, so a
// lookup against ROLE_FAMILY_COMPETENCY_MAP using role_family.label always
// hits a real entry, recognized or not.
export const GENERIC_FAMILY_LABEL = 'General / Specialist'

// Exported so sibling pure modules (e.g. competency-coverage.js's JD/resume
// relevance scoring) can reuse the exact same word-boundary technique
// instead of re-implementing it -- see role-profile.js's classifyRoleFamily()
// header for why bare substring matching is unsafe for this kind of check.
export function wordMatch(text, phrase) {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`\\b${escaped}\\b`, 'i').test(text)
}

// -------------------------------------------------------------------------
// Competency library -- the actual vocabulary. Flat, id-keyed, reusable
// across families (e.g. "ownership" is the SAME competency whether it's
// being probed for a Customer Success Manager or a Software Engineer -- only
// which families choose to prioritize it, and at what depth, differs).
//
// questionTypes is the STRUCTURAL boundary: which of INTERVIEW_QUESTION_TYPES
// this competency is legitimately valid under. Most situational/soft
// competencies are valid under BOTH 'behavioral' (a real past story) and
// 'scenario' (a hypothetical) -- the same underlying trait, different
// question form. A hard-skill competency (coding, SQL, financial modeling...)
// is only ever sensibly 'technical'. An HR-core competency is only 'hr'.
// This is the fact that isCompetencyValidForType()/the matrix-consistency
// test in scripts/smoke-test-competency-matrix.mjs checks EVERY role-family
// mapping against, so a competency can never be curated into a family's
// bucket for a type it isn't structurally valid for.
// -------------------------------------------------------------------------
export const COMPETENCY_LIBRARY = {
  // ---- Generic behavioral/scenario pool (role-agnostic human competencies) ----
  ownership: { label: 'Ownership', questionTypes: ['behavioral', 'scenario'], description: 'Takes personal responsibility for outcomes, including ones outside their formal remit.', goodEvidence: 'A specific instance of driving something to completion without being told to, especially when it was not clearly "their job."' },
  stakeholder_management: { label: 'Stakeholder Management', questionTypes: ['behavioral', 'scenario'], description: 'Builds trust and alignment with people they do not control.', goodEvidence: 'Names the specific stakeholder, the tension, and how they earned buy-in rather than escalating or capitulating.' },
  conflict_resolution: { label: 'Conflict Resolution', questionTypes: ['behavioral', 'scenario'], description: 'Resolves genuine disagreement without damaging the relationship or avoiding the issue.', goodEvidence: 'Describes the actual disagreement, both sides’ positions, and a resolution that was not just "we talked it out."' },
  adaptability: { label: 'Adaptability', questionTypes: ['behavioral', 'scenario'], description: 'Adjusts effectively when plans, priorities, or conditions change.', goodEvidence: 'A concrete change that upended their plan, and what they specifically did differently as a result.' },
  leadership_influence: { label: 'Leadership & Influence', questionTypes: ['behavioral', 'scenario'], description: 'Moves people toward an outcome without relying on formal authority.', goodEvidence: 'Describes who needed convincing, what they were skeptical of, and the specific approach that shifted them.' },
  communication_clarity: { label: 'Communication Clarity', questionTypes: ['behavioral', 'scenario'], description: 'Makes complex information clear and actionable for a specific audience.', goodEvidence: 'A real instance of simplifying something genuinely complex for a specific person or group, with a measurable effect.' },
  collaboration: { label: 'Collaboration', questionTypes: ['behavioral', 'scenario'], description: 'Works effectively across roles or teams toward a shared goal.', goodEvidence: 'Names the other function/team, the shared goal, and their specific contribution to the joint outcome.' },
  initiative: { label: 'Initiative', questionTypes: ['behavioral', 'scenario'], description: 'Identifies and acts on an opportunity or problem before being asked.', goodEvidence: 'Something they started unprompted, with a reason it mattered and what happened after.' },
  receiving_feedback: { label: 'Receiving Feedback', questionTypes: ['behavioral'], description: 'Takes critical feedback well and genuinely changes behavior as a result.', goodEvidence: 'The actual feedback, their initial reaction, and a specific, later, observable change in behavior.' },
  learning_from_failure: { label: 'Learning From Failure', questionTypes: ['behavioral'], description: 'Owns a real failure and extracts a genuine, applied lesson from it.', goodEvidence: 'A real failure (not a disguised success), honest account of their role in it, and what they concretely did differently afterward.' },
  prioritization_under_pressure: { label: 'Prioritization Under Pressure', questionTypes: ['behavioral', 'scenario'], description: 'Makes sound trade-off calls when everything cannot get done.', goodEvidence: 'The actual competing priorities, the criteria used to choose, and what was consciously dropped or delayed.' },
  decision_making_under_uncertainty: { label: 'Decision-Making Under Uncertainty', questionTypes: ['behavioral', 'scenario'], description: 'Makes a reasonable call with incomplete information rather than stalling.', goodEvidence: 'What was unknown, what they did to reduce the uncertainty that was reducible, and the call they made anyway.' },

  // ---- Engineering (technical) ----
  coding_proficiency: { label: 'Coding Proficiency', questionTypes: ['technical'], description: 'Writes correct, readable, reasonably efficient code.', goodEvidence: 'Working, well-reasoned code or pseudocode with sound edge-case handling, not just a plausible-sounding description.' },
  algorithms_and_data_structures: { label: 'Algorithms & Data Structures', questionTypes: ['technical'], description: 'Selects and reasons about appropriate data structures and algorithmic complexity.', goodEvidence: 'Correctly identifies time/space trade-offs and picks a structure that fits the actual access pattern.' },
  system_design_architecture: { label: 'System Design & Architecture', questionTypes: ['technical'], description: 'Designs a system that meets real scale, reliability, and maintainability constraints.', goodEvidence: 'Names concrete components, their failure modes, and why this shape over a simpler or more complex alternative.' },
  api_design: { label: 'API Design', questionTypes: ['technical'], description: 'Designs interfaces that are consistent, versionable, and hard to misuse.', goodEvidence: 'Concrete resource/endpoint shape with a reasoned stance on versioning, error handling, or backward compatibility.' },
  database_design: { label: 'Database Design', questionTypes: ['technical'], description: 'Models data and access patterns correctly for the actual read/write shape.', goodEvidence: 'A schema or indexing choice justified by an actual query pattern, not a generic best-practice recitation.' },
  testing_and_quality: { label: 'Testing & Quality', questionTypes: ['technical'], description: 'Builds confidence in correctness through deliberate testing practice.', goodEvidence: 'Specific test strategy (unit/integration/contract, coverage of edge cases) tied to a real risk, not "I write tests."' },
  scalability_and_performance: { label: 'Scalability & Performance', questionTypes: ['technical'], description: 'Diagnoses and improves system performance under real load.', goodEvidence: 'A real bottleneck they found (with evidence: profiling, metrics) and the specific fix, with a measured result.' },
  debugging_and_troubleshooting: { label: 'Debugging & Troubleshooting', questionTypes: ['technical'], description: 'Systematically isolates the root cause of a technical problem.', goodEvidence: 'A clear hypothesis-and-elimination process, not a guess that happened to work.' },
  code_review_practices: { label: 'Code Review Practices', questionTypes: ['technical'], description: 'Gives and receives code review feedback that improves quality without stalling delivery.', goodEvidence: 'A specific review comment they gave or received that changed the outcome, and why.' },
  technical_tradeoff_reasoning: { label: 'Technical Trade-off Reasoning', questionTypes: ['technical'], description: 'Weighs competing technical options against real constraints (time, cost, risk).', goodEvidence: 'States the options actually considered, the constraint that decided it, and what was consciously given up.' },

  // ---- Data / ML (technical) ----
  data_analysis_and_sql: { label: 'Data Analysis & SQL', questionTypes: ['technical'], description: 'Extracts correct, relevant answers from raw data using querying/analysis tools.', goodEvidence: 'A specific query approach or analysis method that correctly answers the stated business question.' },
  statistical_reasoning: { label: 'Statistical Reasoning', questionTypes: ['technical'], description: 'Applies sound statistical judgment, including about uncertainty and bias.', goodEvidence: 'Correctly flags a confound, sample-size issue, or significance concern most people would miss.' },
  experiment_design: { label: 'Experiment Design (A/B Testing)', questionTypes: ['technical'], description: 'Designs a valid experiment to answer a causal question.', goodEvidence: 'Names the hypothesis, randomization unit, guardrail metrics, and how long/how large the test needed to be.' },
  data_pipeline_engineering: { label: 'Data Pipeline Engineering', questionTypes: ['technical'], description: 'Builds reliable, maintainable data pipelines.', goodEvidence: 'A concrete pipeline design decision (batch vs. stream, idempotency, backfill strategy) with the reasoning behind it.' },
  data_quality_and_governance: { label: 'Data Quality & Governance', questionTypes: ['technical'], description: 'Catches and prevents bad data from silently corrupting downstream decisions.', goodEvidence: 'A real data-quality issue they caught, how, and what they changed to prevent recurrence.' },
  ml_modeling: { label: 'ML Modeling', questionTypes: ['technical'], description: 'Selects, trains, and validates a model appropriate to the problem.', goodEvidence: 'Justifies model choice and evaluation metric against the actual problem shape, not just "used XGBoost."' },
  dashboarding_and_reporting: { label: 'Dashboarding & Reporting', questionTypes: ['technical'], description: 'Turns data into something a non-technical stakeholder can act on.', goodEvidence: 'A dashboard/report design decision driven by what the audience actually needed to decide.' },
  data_storytelling: { label: 'Data Storytelling', questionTypes: ['technical'], description: 'Presents a data-driven finding persuasively and honestly.', goodEvidence: 'A specific instance of a data finding changing a real decision, and how it was framed to land.' },

  // ---- Product (technical/functional) ----
  product_discovery: { label: 'Product Discovery', questionTypes: ['technical'], description: 'Uncovers real user problems before committing to a solution.', goodEvidence: 'A specific discovery method used and a genuine insight it surfaced that changed the plan.' },
  prioritization_frameworks: { label: 'Prioritization Frameworks', questionTypes: ['technical'], description: 'Uses a defensible method to decide what to build next.', goodEvidence: 'Names the actual framework/criteria used on a real roadmap decision, not a textbook definition.' },
  product_strategy: { label: 'Product Strategy', questionTypes: ['technical'], description: 'Connects a product bet to a real business or market outcome.', goodEvidence: 'A strategic bet they made, the market/business reasoning behind it, and the result.' },
  metrics_and_experimentation: { label: 'Metrics & Experimentation', questionTypes: ['technical'], description: 'Defines and uses the right success metrics for a product decision.', goodEvidence: 'The specific metric chosen, why it was the right one (and what it deliberately traded off), and what it showed.' },
  roadmap_communication: { label: 'Roadmap Communication', questionTypes: ['technical'], description: 'Communicates product direction clearly to engineering, sales, and leadership.', goodEvidence: 'A real instance of getting a skeptical audience aligned on a roadmap decision.' },
  user_research: { label: 'User Research', questionTypes: ['technical'], description: 'Gathers and correctly interprets direct user input.', goodEvidence: 'A specific research method, what it revealed that surprised them, and what changed as a result.' },

  // ---- Design (technical/functional) ----
  design_process: { label: 'Design Process', questionTypes: ['technical'], description: 'Runs a deliberate process from problem to validated solution.', goodEvidence: 'Walks through their actual process on a real project, not a generic design-thinking recitation.' },
  user_centered_thinking: { label: 'User-Centered Thinking', questionTypes: ['technical'], description: 'Grounds design decisions in real user needs over aesthetic preference.', goodEvidence: 'A design decision they changed because of user evidence, even though they personally preferred another direction.' },
  design_systems: { label: 'Design Systems', questionTypes: ['technical'], description: 'Builds and maintains reusable, consistent design components at scale.', goodEvidence: 'A concrete design-system decision and the consistency/velocity problem it solved.' },
  design_critique_and_iteration: { label: 'Design Critique & Iteration', questionTypes: ['technical'], description: 'Gives and incorporates design critique effectively.', goodEvidence: 'A specific piece of critique that meaningfully changed a design, and why they agreed with it.' },

  // ---- Sales (technical/functional) ----
  qualification: { label: 'Qualification', questionTypes: ['technical'], description: 'Correctly assesses whether a prospect is a real, winnable opportunity.', goodEvidence: 'The specific qualification criteria used and a case where it correctly killed or advanced a deal.' },
  pipeline_management: { label: 'Pipeline Management', questionTypes: ['technical'], description: 'Keeps a healthy, accurately-staged pipeline.', goodEvidence: 'A specific practice for pipeline hygiene/coverage and how it changed outcomes.' },
  forecasting_accuracy: { label: 'Forecasting Accuracy', questionTypes: ['technical'], description: 'Predicts deal outcomes and timing with real discipline.', goodEvidence: 'A concrete forecasting method and an instance of it being right (or a miss they learned from).' },
  negotiation: { label: 'Negotiation', questionTypes: ['technical'], description: 'Reaches favorable terms without damaging the relationship.', goodEvidence: 'The actual sticking point, their approach, and the outcome versus their opening position.' },
  enterprise_selling: { label: 'Enterprise Selling', questionTypes: ['technical'], description: 'Navigates complex, multi-stakeholder enterprise deal cycles.', goodEvidence: 'Names the stakeholders involved, the internal politics, and how they built a multi-threaded champion strategy.' },
  account_strategy: { label: 'Account Strategy', questionTypes: ['technical'], description: 'Grows and protects a strategic account over time, not just one deal.', goodEvidence: 'A specific account-growth plan and evidence it expanded the relationship, not a single transaction.' },
  prospecting: { label: 'Prospecting & Pipeline Generation', questionTypes: ['technical'], description: 'Generates a consistent flow of qualified opportunities.', goodEvidence: 'A specific prospecting method/channel and a measurable result from it.' },
  objection_handling: { label: 'Objection Handling', questionTypes: ['technical'], description: 'Responds to real buyer objections without being defensive or pushy.', goodEvidence: 'The actual objection raised and the specific response that moved the deal forward.' },

  // ---- Marketing (technical/functional) ----
  campaign_strategy: { label: 'Campaign Strategy', questionTypes: ['technical'], description: 'Designs a campaign around a clear objective and audience.', goodEvidence: 'A specific campaign, its objective, targeting logic, and the measured result.' },
  brand_positioning: { label: 'Brand Positioning', questionTypes: ['technical'], description: 'Defines a differentiated, defensible market position.', goodEvidence: 'A positioning decision, the competitive reasoning behind it, and how it changed messaging or results.' },
  growth_and_demand_generation: { label: 'Growth & Demand Generation', questionTypes: ['technical'], description: 'Builds repeatable systems that generate qualified demand.', goodEvidence: 'A specific growth lever pulled, with before/after numbers.' },
  marketing_analytics: { label: 'Marketing Analytics', questionTypes: ['technical'], description: 'Uses data to attribute results and guide marketing spend.', goodEvidence: 'A specific attribution/measurement decision and a budget or strategy change it drove.' },
  content_strategy: { label: 'Content Strategy', questionTypes: ['technical'], description: 'Plans content that serves a specific audience and funnel stage.', goodEvidence: 'A content decision tied to a specific audience/funnel goal, with a measured outcome.' },
  channel_expertise: { label: 'Channel Expertise (SEO/Paid/Social/etc.)', questionTypes: ['technical'], description: 'Understands the real mechanics of a specific marketing channel.', goodEvidence: 'Channel-specific technical detail (not generic marketing-speak) tied to a real result.' },

  // ---- Customer Success / Support (technical/functional) ----
  onboarding: { label: 'Onboarding', questionTypes: ['technical'], description: 'Gets a new customer to real value quickly and reliably.', goodEvidence: 'A specific onboarding approach and how it measurably shortened time-to-value.' },
  adoption: { label: 'Product Adoption', questionTypes: ['technical'], description: 'Drives genuine, sustained usage of the product, not just initial activation.', goodEvidence: 'A concrete adoption play and the usage-metric change it caused.' },
  retention: { label: 'Retention', questionTypes: ['technical'], description: 'Keeps customers renewing by ensuring they realize ongoing value.', goodEvidence: 'A specific retention motion and evidence it prevented churn, not just a general philosophy.' },
  renewal_and_expansion: { label: 'Renewal & Expansion', questionTypes: ['technical'], description: 'Grows account value through upsell/cross-sell grounded in real customer need.', goodEvidence: 'A specific expansion they drove, the customer need it was grounded in, and the resulting number.' },
  customer_health_management: { label: 'Customer Health Management', questionTypes: ['technical'], description: 'Reads and acts on leading indicators of account risk or opportunity before they become obvious.', goodEvidence: 'A specific health signal they tracked, the threshold that triggered action, and what they did.' },
  qbr_and_executive_reporting: { label: 'QBR & Executive Reporting', questionTypes: ['technical'], description: 'Runs a business review that a senior customer stakeholder finds genuinely valuable.', goodEvidence: 'What made a specific QBR land with an executive, beyond a generic status update.' },
  customer_outcomes_orientation: { label: 'Customer Outcomes Orientation', questionTypes: ['technical'], description: 'Ties their work to the customer’s actual business outcome, not just product usage.', goodEvidence: 'Connects a specific action to a customer’s measurable business result, not just a feature adopted.' },

  // ---- Operations (technical/functional) ----
  process_design_and_improvement: { label: 'Process Design & Improvement', questionTypes: ['technical'], description: 'Designs or fixes a process to remove real friction or waste.', goodEvidence: 'A specific broken process, the redesign, and the measured improvement.' },
  program_management: { label: 'Program/Project Management', questionTypes: ['technical'], description: 'Coordinates a multi-workstream effort to a real deadline.', goodEvidence: 'A specific program, the coordination mechanism used, and how a real risk to the deadline was handled.' },
  cross_functional_execution: { label: 'Cross-Functional Execution', questionTypes: ['technical'], description: 'Gets work done across teams that do not report to them.', goodEvidence: 'Names the teams involved and the specific mechanism used to keep everyone aligned and moving.' },
  vendor_and_supply_chain_management: { label: 'Vendor & Supply Chain Management', questionTypes: ['technical'], description: 'Manages external vendors/suppliers to reliable, cost-effective outcomes.', goodEvidence: 'A specific vendor issue (cost, quality, reliability) and how it was resolved.' },
  operational_metrics_and_rigor: { label: 'Operational Metrics & Rigor', questionTypes: ['technical'], description: 'Runs operations against real, tracked metrics rather than gut feel.', goodEvidence: 'A specific operational metric they owned and a concrete action taken because of it.' },

  // ---- Finance (technical/functional) ----
  financial_analysis: { label: 'Financial Analysis', questionTypes: ['technical'], description: 'Analyzes financial data to inform a real business decision.', goodEvidence: 'A specific analysis, the decision it informed, and the actual numbers involved.' },
  budgeting_and_forecasting: { label: 'Budgeting & Forecasting', questionTypes: ['technical'], description: 'Builds and defends a realistic budget or forecast.', goodEvidence: 'A specific forecast/budget decision, the assumptions behind it, and how accurate it turned out to be.' },
  financial_reporting: { label: 'Financial Reporting', questionTypes: ['technical'], description: 'Produces accurate, timely, well-controlled financial reports.', goodEvidence: 'A specific reporting improvement or a close-process issue they caught and fixed.' },
  controls_and_compliance: { label: 'Controls & Compliance', questionTypes: ['technical'], description: 'Identifies and closes real financial control gaps.', goodEvidence: 'A specific control gap they found and the fix, not a generic compliance statement.' },
  business_partnering: { label: 'Business Partnering', questionTypes: ['technical'], description: 'Translates financial insight into guidance a non-finance leader can use.', goodEvidence: 'A specific instance of finance analysis changing a business leader’s decision.' },

  // ---- HR / People (technical/functional) ----
  talent_acquisition: { label: 'Talent Acquisition', questionTypes: ['technical'], description: 'Runs a hiring process that finds and closes the right candidates.', goodEvidence: 'A specific hiring challenge (pipeline, close rate, quality) and the concrete fix.' },
  employee_relations: { label: 'Employee Relations', questionTypes: ['technical'], description: 'Handles sensitive employee situations fairly and defensibly.', goodEvidence: 'A specific (appropriately anonymized) ER situation and how it was handled fairly and correctly.' },
  performance_management_process: { label: 'Performance Management Process', questionTypes: ['technical'], description: 'Designs or runs a performance process that actually improves performance.', goodEvidence: 'A specific improvement to a performance/review process and its measured effect.' },
  hr_compliance: { label: 'HR Compliance', questionTypes: ['technical'], description: 'Keeps people programs compliant with real legal/policy requirements.', goodEvidence: 'A specific compliance risk they identified and closed.' },
  org_design_and_workforce_planning: { label: 'Org Design & Workforce Planning', questionTypes: ['technical'], description: 'Designs team/org structure to match real business needs.', goodEvidence: 'A specific org-design decision, the business need behind it, and the outcome.' },

  // ---- Executive / Leadership (technical/functional, for titles with no other functional signal) ----
  organizational_strategy: { label: 'Organizational Strategy', questionTypes: ['technical'], description: 'Sets a coherent strategy across a whole function or company.', goodEvidence: 'A specific strategic call, the reasoning, and the measurable organizational result.' },
  executive_stakeholder_management: { label: 'Executive Stakeholder Management', questionTypes: ['technical'], description: 'Manages board, investor, or C-suite relationships effectively.', goodEvidence: 'A specific executive-level relationship they managed through real tension.' },
  p_and_l_ownership: { label: 'P&L Ownership', questionTypes: ['technical'], description: 'Owns and improves a real profit-and-loss outcome.', goodEvidence: 'The actual P&L lever they pulled and the financial result.' },
  change_management_practice: { label: 'Change Management', questionTypes: ['technical'], description: 'Leads an organization through a real, disruptive change.', goodEvidence: 'A specific organizational change, the resistance encountered, and how it was actually overcome.' },

  // ---- General / Specialist fallback (deliberately generic -- JD/resume
  // grounding at generation time, not this static module, is what should
  // sharpen these for an unrecognized role) ----
  role_specific_expertise: { label: 'Role-Specific Expertise', questionTypes: ['technical'], description: 'Deliberately generic placeholder for an unrecognized role family — ground this using the actual JD/resume text rather than treating it as a fixed competency.', goodEvidence: 'Concrete, specific expertise relevant to whatever this particular role actually requires.' },
  process_and_tools_proficiency: { label: 'Process & Tools Proficiency', questionTypes: ['technical'], description: 'Uses the real tools/processes of the role effectively.', goodEvidence: 'A specific tool/process and a concrete example of using it to solve a real problem.' },
  domain_learning_agility: { label: 'Domain Learning Agility', questionTypes: ['technical'], description: 'Picks up unfamiliar domain knowledge quickly enough to be effective.', goodEvidence: 'A specific instance of getting genuinely up to speed in an unfamiliar area fast, with evidence it worked.' },

  // ---- Scenario-specific (concrete, crisis/situation-shaped; also valid as
  // real past-behavior stories when a candidate genuinely lived one) ----
  escalation_handling: { label: 'Escalation Handling', questionTypes: ['scenario', 'behavioral'], description: 'De-escalates and resolves a customer/stakeholder escalation.', goodEvidence: 'A structured approach to the specific escalation: diagnosis, communication, and resolution.' },
  churn_risk_response: { label: 'Churn Risk Response', questionTypes: ['scenario', 'behavioral'], description: 'Recognizes and responds to a customer at real risk of leaving.', goodEvidence: 'The specific risk signals noticed and the concrete recovery plan, not just "I’d reach out."' },
  executive_stakeholder_conflict: { label: 'Executive Stakeholder Conflict', questionTypes: ['scenario', 'behavioral'], description: 'Navigates disagreement with a senior customer/company stakeholder.', goodEvidence: 'How they held their ground or adapted appropriately with someone senior to them, and the outcome.' },
  adoption_decline_response: { label: 'Adoption Decline Response', questionTypes: ['scenario', 'behavioral'], description: 'Diagnoses and reverses declining product usage in an account.', goodEvidence: 'A specific diagnostic approach to falling usage and the intervention that reversed it.' },
  production_incident_response: { label: 'Production Incident Response', questionTypes: ['scenario', 'behavioral'], description: 'Leads or contributes effectively during a live production incident.', goodEvidence: 'Concrete incident-response steps (triage, comms, mitigation, root cause) in the right order.' },
  technical_tradeoff_under_deadline: { label: 'Technical Trade-off Under Deadline', questionTypes: ['scenario', 'behavioral'], description: 'Makes a sound technical compromise when time is the binding constraint.', goodEvidence: 'The specific corner considered for cutting, the risk assessment, and what was actually decided.' },
  legacy_system_migration_scenario: { label: 'Legacy System Migration', questionTypes: ['scenario', 'behavioral'], description: 'Plans or executes a migration off a legacy system without breaking production.', goodEvidence: 'A concrete migration strategy (phased cutover, dual-write, rollback plan) grounded in real risk.' },
  prioritization_conflict_scenario: { label: 'Prioritization Conflict', questionTypes: ['scenario', 'behavioral'], description: 'Resolves a genuine conflict between competing roadmap priorities.', goodEvidence: 'The actual competing asks, the framework used to decide, and who was disappointed and why that was right.' },
  launch_failure_scenario: { label: 'Launch Failure Response', questionTypes: ['scenario', 'behavioral'], description: 'Responds when a product launch does not go as planned.', goodEvidence: 'What specifically went wrong, how it was diagnosed, and the concrete recovery action.' },
  stakeholder_disagreement_scenario: { label: 'Stakeholder Disagreement', questionTypes: ['scenario', 'behavioral'], description: 'Resolves a genuine disagreement between engineering, design, and business stakeholders.', goodEvidence: 'The real positions in tension and how a decision was actually reached.' },
  deal_at_risk_scenario: { label: 'Deal at Risk', questionTypes: ['scenario', 'behavioral'], description: 'Recovers a sales deal that is at real risk of falling through.', goodEvidence: 'The specific risk to the deal and the concrete recovery action, not generic reassurance.' },
  competitive_displacement_scenario: { label: 'Competitive Displacement', questionTypes: ['scenario', 'behavioral'], description: 'Wins or defends a deal against a specific, credible competitor.', goodEvidence: 'The actual competitive threat and the specific differentiation used against it.' },
  pricing_pushback_scenario: { label: 'Pricing Pushback', questionTypes: ['scenario', 'behavioral'], description: 'Handles real pushback on price without simply discounting.', goodEvidence: 'The specific pushback and how value (not just discount) was used to address it.' },
  conflicting_metrics_scenario: { label: 'Conflicting Metrics', questionTypes: ['scenario', 'behavioral'], description: 'Resolves a situation where two data sources or metrics disagree.', goodEvidence: 'The specific investigation that found the real discrepancy and which number turned out to be right, and why.' },
  data_quality_crisis_scenario: { label: 'Data Quality Crisis', questionTypes: ['scenario', 'behavioral'], description: 'Responds when a serious data quality issue is discovered in production.', goodEvidence: 'Concrete containment and correction steps, including how stakeholders who relied on the bad data were handled.' },
  campaign_underperformance_scenario: { label: 'Campaign Underperformance', questionTypes: ['scenario', 'behavioral'], description: 'Diagnoses and responds to a marketing campaign that is missing its target.', goodEvidence: 'The specific diagnostic steps taken mid-campaign and the concrete adjustment made.' },
  budget_cut_scenario: { label: 'Budget Cut Response', questionTypes: ['scenario', 'behavioral'], description: 'Reprioritizes effectively when budget is unexpectedly cut.', goodEvidence: 'The actual trade-offs made and the reasoning behind what was protected vs. cut.' },
  design_feedback_conflict_scenario: { label: 'Design Feedback Conflict', questionTypes: ['scenario', 'behavioral'], description: 'Handles conflicting design feedback from stakeholders with equal authority.', goodEvidence: 'How the actual conflicting feedback was reconciled, not just "I found a compromise."' },
  process_breakdown_scenario: { label: 'Process Breakdown', questionTypes: ['scenario', 'behavioral'], description: 'Responds when an operational process fails in production/real time.', goodEvidence: 'Concrete triage and fix steps for a specific process breakdown, plus the prevention put in place after.' },
  resource_constraint_scenario: { label: 'Resource Constraint Response', questionTypes: ['scenario', 'behavioral'], description: 'Delivers a real operational outcome despite a genuine resource shortfall.', goodEvidence: 'The actual constraint and the specific work-around, not just "we made it work."' },
  forecast_miss_scenario: { label: 'Forecast Miss Response', questionTypes: ['scenario', 'behavioral'], description: 'Responds when a financial forecast turns out to be significantly wrong.', goodEvidence: 'The specific cause of the miss identified and the concrete correction to the forecasting process.' },
  audit_finding_scenario: { label: 'Audit Finding Response', questionTypes: ['scenario', 'behavioral'], description: 'Responds to a real audit finding or control gap.', goodEvidence: 'The specific finding, the root-cause investigation, and the concrete remediation.' },
  workplace_conflict_scenario: { label: 'Workplace Conflict Mediation', questionTypes: ['scenario', 'behavioral'], description: 'Mediates a real conflict between employees fairly.', goodEvidence: 'A specific (appropriately anonymized) conflict and how it was resolved fairly for both sides.' },
  policy_exception_scenario: { label: 'Policy Exception Judgment', questionTypes: ['scenario', 'behavioral'], description: 'Decides when to make a fair exception to policy versus holding the line.', goodEvidence: 'The specific case, the competing considerations, and the reasoning behind the actual call made.' },
  crisis_leadership_scenario: { label: 'Crisis Leadership', questionTypes: ['scenario', 'behavioral'], description: 'Leads an organization through a genuine, high-stakes crisis.', goodEvidence: 'Concrete decisions made under real pressure and how the organization was kept aligned.' },
  reorg_scenario: { label: 'Reorganization Leadership', questionTypes: ['scenario', 'behavioral'], description: 'Leads a team or org through a real structural reorganization.', goodEvidence: 'The reasoning behind the specific reorg and how the human impact was actually handled.' },
  ambiguous_priority_conflict_scenario: { label: 'Ambiguous Priority Conflict', questionTypes: ['scenario', 'behavioral'], description: 'Resolves a genuine conflict between priorities with no obvious right answer.', goodEvidence: 'The real trade-off and the reasoning that broke the tie, not a false claim that there was no trade-off.' },
  resource_constraint_generic_scenario: { label: 'General Resource Constraint', questionTypes: ['scenario', 'behavioral'], description: 'Delivers under a real constraint (time, budget, people) outside their control.', goodEvidence: 'The actual constraint and the specific, concrete adaptation made.' },

  // ---- HR core (shared across every role family) ----
  career_motivation: { label: 'Career Motivation', questionTypes: ['hr'], description: 'Has a coherent, genuine reason for pursuing this specific move.', goodEvidence: 'A specific, consistent reason connecting their background to this particular role, not a generic answer.' },
  role_transition_reasoning: { label: 'Role Transition Reasoning', questionTypes: ['hr'], description: 'Explains why they are leaving/have left their current situation credibly.', goodEvidence: 'A coherent, non-evasive explanation consistent with the rest of their story.' },
  compensation_and_logistics_fit: { label: 'Compensation & Logistics Fit', questionTypes: ['hr'], description: 'Has realistic, clearly-stated compensation and logistical expectations.', goodEvidence: 'A specific, reasoned number/range and clarity on logistics (location, notice, visa where relevant).' },
  culture_and_values_fit: { label: 'Culture & Values Fit', questionTypes: ['hr'], description: 'Shows genuine, specific alignment with how this team/company actually works.', goodEvidence: 'A specific value or working norm they connect with, backed by their own past behavior, not a generic platitude.' },
  long_term_career_trajectory: { label: 'Long-Term Career Trajectory', questionTypes: ['hr'], description: 'Has a plausible, self-aware sense of where they are headed.', goodEvidence: 'A specific, plausible trajectory that this role genuinely advances, not a vague "growth" answer.' },
  availability_and_notice_period: { label: 'Availability & Notice Period', questionTypes: ['hr'], description: 'Is clear and realistic about when they can actually start.', goodEvidence: 'A specific, credible timeline and any real constraints on it.' },
}

export const HR_CORE_COMPETENCY_IDS = [
  'career_motivation', 'role_transition_reasoning', 'compensation_and_logistics_fit',
  'culture_and_values_fit', 'long_term_career_trajectory', 'availability_and_notice_period',
]

function safeIds(ids) { return Array.isArray(ids) ? ids : [] }

// -------------------------------------------------------------------------
// Role family -> interview type -> competency ids. Keyed by EXACTLY the
// labels role-profile.js's ROLE_FAMILIES produces, plus GENERIC_FAMILY_LABEL
// for the unrecognized-title fallback. `hr` is deliberately absent from every
// entry -- HR is role-agnostic by Gaurav's own definition ("career,
// motivation, employment and HR topics"), so resolveCompetencyPlan() always
// serves HR_CORE_COMPETENCY_IDS regardless of family.
// -------------------------------------------------------------------------
export const ROLE_FAMILY_COMPETENCY_MAP = {
  'Engineering': {
    behavioral: safeIds(['ownership', 'collaboration', 'adaptability', 'receiving_feedback', 'learning_from_failure', 'communication_clarity']),
    technical: safeIds(['coding_proficiency', 'algorithms_and_data_structures', 'system_design_architecture', 'api_design', 'database_design', 'testing_and_quality', 'scalability_and_performance', 'debugging_and_troubleshooting', 'code_review_practices', 'technical_tradeoff_reasoning']),
    scenario: safeIds(['production_incident_response', 'technical_tradeoff_under_deadline', 'legacy_system_migration_scenario']),
  },
  'Data / ML': {
    behavioral: safeIds(['ownership', 'communication_clarity', 'collaboration', 'adaptability', 'initiative']),
    technical: safeIds(['data_analysis_and_sql', 'statistical_reasoning', 'experiment_design', 'data_pipeline_engineering', 'data_quality_and_governance', 'ml_modeling', 'dashboarding_and_reporting', 'data_storytelling']),
    scenario: safeIds(['conflicting_metrics_scenario', 'data_quality_crisis_scenario', 'technical_tradeoff_under_deadline']),
  },
  'Product': {
    behavioral: safeIds(['ownership', 'stakeholder_management', 'leadership_influence', 'communication_clarity', 'prioritization_under_pressure']),
    technical: safeIds(['product_discovery', 'prioritization_frameworks', 'product_strategy', 'metrics_and_experimentation', 'roadmap_communication', 'user_research']),
    scenario: safeIds(['prioritization_conflict_scenario', 'launch_failure_scenario', 'stakeholder_disagreement_scenario']),
  },
  'Design': {
    behavioral: safeIds(['collaboration', 'receiving_feedback', 'communication_clarity', 'adaptability']),
    technical: safeIds(['design_process', 'user_centered_thinking', 'design_systems', 'design_critique_and_iteration']),
    scenario: safeIds(['design_feedback_conflict_scenario', 'stakeholder_disagreement_scenario']),
  },
  'Sales': {
    behavioral: safeIds(['ownership', 'stakeholder_management', 'adaptability', 'initiative', 'decision_making_under_uncertainty']),
    technical: safeIds(['qualification', 'pipeline_management', 'forecasting_accuracy', 'negotiation', 'enterprise_selling', 'account_strategy', 'prospecting', 'objection_handling']),
    scenario: safeIds(['deal_at_risk_scenario', 'competitive_displacement_scenario', 'pricing_pushback_scenario']),
  },
  'Marketing': {
    behavioral: safeIds(['ownership', 'communication_clarity', 'collaboration', 'initiative', 'adaptability']),
    technical: safeIds(['campaign_strategy', 'brand_positioning', 'growth_and_demand_generation', 'marketing_analytics', 'content_strategy', 'channel_expertise']),
    scenario: safeIds(['campaign_underperformance_scenario', 'budget_cut_scenario']),
  },
  'Customer Success / Support': {
    behavioral: safeIds(['ownership', 'stakeholder_management', 'conflict_resolution', 'adaptability', 'leadership_influence']),
    technical: safeIds(['onboarding', 'adoption', 'retention', 'renewal_and_expansion', 'customer_health_management', 'qbr_and_executive_reporting', 'customer_outcomes_orientation']),
    scenario: safeIds(['escalation_handling', 'churn_risk_response', 'executive_stakeholder_conflict', 'adoption_decline_response']),
  },
  'Operations': {
    behavioral: safeIds(['ownership', 'collaboration', 'prioritization_under_pressure', 'adaptability', 'initiative']),
    technical: safeIds(['process_design_and_improvement', 'program_management', 'cross_functional_execution', 'vendor_and_supply_chain_management', 'operational_metrics_and_rigor']),
    scenario: safeIds(['process_breakdown_scenario', 'resource_constraint_scenario']),
  },
  'Finance': {
    behavioral: safeIds(['ownership', 'communication_clarity', 'decision_making_under_uncertainty', 'collaboration']),
    technical: safeIds(['financial_analysis', 'budgeting_and_forecasting', 'financial_reporting', 'controls_and_compliance', 'business_partnering']),
    scenario: safeIds(['forecast_miss_scenario', 'audit_finding_scenario']),
  },
  'HR / People': {
    behavioral: safeIds(['stakeholder_management', 'conflict_resolution', 'communication_clarity', 'ownership']),
    technical: safeIds(['talent_acquisition', 'employee_relations', 'performance_management_process', 'hr_compliance', 'org_design_and_workforce_planning']),
    scenario: safeIds(['workplace_conflict_scenario', 'policy_exception_scenario']),
  },
  'Executive / Leadership': {
    behavioral: safeIds(['leadership_influence', 'decision_making_under_uncertainty', 'stakeholder_management', 'ownership']),
    technical: safeIds(['organizational_strategy', 'executive_stakeholder_management', 'p_and_l_ownership', 'change_management_practice']),
    scenario: safeIds(['crisis_leadership_scenario', 'reorg_scenario']),
  },
  [GENERIC_FAMILY_LABEL]: {
    behavioral: safeIds(['ownership', 'communication_clarity', 'collaboration', 'adaptability', 'prioritization_under_pressure']),
    technical: safeIds(['role_specific_expertise', 'process_and_tools_proficiency', 'domain_learning_agility']),
    scenario: safeIds(['ambiguous_priority_conflict_scenario', 'resource_constraint_generic_scenario']),
  },
}

export function getCompetency(id) {
  const c = COMPETENCY_LIBRARY[id]
  return c ? { id, ...c } : null
}

// The STRUCTURAL boundary check: is this competency legitimately probeable
// under this interview type, per its own library entry. Pure data lookup --
// this is what makes category drift structurally hard rather than merely
// prompt-instructed, because every question the (not-yet-built) generation
// layer asks is grown from a competency chosen via resolveCompetencyPlan(),
// whose type is already fixed by construction.
export function isCompetencyValidForType(id, type) {
  const c = COMPETENCY_LIBRARY[id]
  return !!c && Array.isArray(c.questionTypes) && c.questionTypes.includes(type)
}

// -------------------------------------------------------------------------
// Seniority depth tiers. role-profile.js's own seniority.level is a coarser
// 5-rung scale (Entry/Intern, Mid-Level, Senior, Staff/Lead/Principal,
// Manager/Director/Executive) -- correct for ATS-style resume/JD alignment,
// but the governing directive explicitly wants 8 finer tiers for INTERVIEW
// DEPTH purposes (a first-line Manager and a VP should not get the same
// depth of question). Rather than forking role-profile.js's own resolver
// (point 12: extend, don't replace), this derives the finer tier from the
// SAME already-resolved roleProfile object it already exposes: a keyword
// pass over roleProfile.role (already resolved, e.g. "VP of Engineering"),
// falling back to a sensible default within roleProfile.seniority.level when
// no finer keyword is present. role-profile.js itself is never modified.
// -------------------------------------------------------------------------
export const DEPTH_TIERS = [
  { tier: 'entry', rank: 0, label: 'Entry-level', keywords: ['intern', 'internship', 'trainee', 'entry level', 'entry-level', 'graduate'], reasoningScope: 'Assess whether they can execute a well-defined individual task with guidance, and whether they show real willingness to learn from feedback.' },
  { tier: 'junior', rank: 1, label: 'Junior', keywords: ['junior'], reasoningScope: 'Assess whether they can execute a well-defined task independently with occasional guidance, applying what they were taught rather than inventing a new approach.' },
  { tier: 'mid', rank: 2, label: 'Mid-level', keywords: ['mid-level', 'mid level', 'associate'], reasoningScope: 'Assess whether they can own a defined piece of work end-to-end without step-by-step direction, and make reasonable trade-off calls within their own scope.' },
  { tier: 'senior', rank: 3, label: 'Senior', keywords: ['senior', 'sr.'], reasoningScope: 'Assess whether they can design their own approach to an ambiguous problem, anticipate second-order consequences, and informally influence peers without formal authority.' },
  { tier: 'lead', rank: 4, label: 'Lead', keywords: ['lead', 'staff', 'principal'], reasoningScope: 'Assess whether they can set technical or functional direction for a small group, resolve competing approaches among peers, and represent the work to adjacent teams.' },
  { tier: 'manager', rank: 5, label: 'Manager', keywords: ['manager'], reasoningScope: 'Assess whether they can be accountable for a team’s outcomes, not just their own — including people decisions, prioritization across workstreams, and coaching direct reports.' },
  { tier: 'director', rank: 6, label: 'Director', keywords: ['director', 'head of'], reasoningScope: 'Assess whether they can set strategy and allocate resources across multiple teams or a whole function, and are accountable for outcomes they influence but do not directly execute.' },
  { tier: 'vp_executive', rank: 7, label: 'VP / Executive', keywords: ['vp', 'vice president', 'chief', 'president', 'executive', 'ceo', 'coo', 'cto', 'cfo'], reasoningScope: 'Assess whether they can reason at the level of enterprise-wide or multi-year strategy, manage executive/board-level stakeholders, and own outcomes across the organization, not just a function.' },
]

// role-profile.js seniority.level (1-5) -> a sensible default fine tier when
// roleProfile.role carries no finer keyword signal of its own.
const LEVEL_DEFAULT_TIER = { 1: 'entry', 2: 'mid', 3: 'senior', 4: 'lead', 5: 'manager' }

export function resolveDepthTier(roleProfile) {
  const roleText = String(roleProfile?.role || '')
  let best = null
  for (const t of DEPTH_TIERS) {
    if (t.keywords.some((kw) => wordMatch(roleText, kw))) {
      if (!best || t.rank > best.rank) best = t
    }
  }
  if (best) return best.tier
  const level = roleProfile?.seniority?.level
  return LEVEL_DEFAULT_TIER[level] || 'mid'
}

export function describeDepthGuidance(tier, competencyLabel) {
  const t = DEPTH_TIERS.find((d) => d.tier === tier) || DEPTH_TIERS.find((d) => d.tier === 'mid')
  return competencyLabel ? `${t.label} depth for "${competencyLabel}": ${t.reasoningScope}` : `${t.label} depth: ${t.reasoningScope}`
}

// -------------------------------------------------------------------------
// The core resolver: ROLE FAMILY + INTERVIEW TYPE -> COMPETENCY SET.
// Never fails -- an unrecognized role family transparently falls back to
// GENERIC_FAMILY_LABEL's deliberately generic set (used_fallback_family:true
// tells a caller/telemetry this happened, without ever blocking generation).
// -------------------------------------------------------------------------
export function resolveCompetencyPlan({ roleProfile, type, count } = {}) {
  if (!INTERVIEW_QUESTION_TYPES.includes(type)) {
    return { role_family: null, type: type ?? null, depth_tier: null, used_fallback_family: false, competencies: [], error: 'invalid_type' }
  }
  const familyLabel = roleProfile?.role_family?.label
  const familyMap = ROLE_FAMILY_COMPETENCY_MAP[familyLabel]
  const effectiveMap = familyMap || ROLE_FAMILY_COMPETENCY_MAP[GENERIC_FAMILY_LABEL]
  const depthTier = resolveDepthTier(roleProfile)

  // used_fallback_family is type-aware by design, not just "did the family
  // resolve at all": HR's competency source (HR_CORE_COMPETENCY_IDS, a few
  // lines below) never reads effectiveMap/the family map -- HR is
  // role-agnostic by definition (see the ROLE_FAMILY_COMPETENCY_MAP comment
  // above). So an unmapped family label is never a "fallback" for an HR
  // question -- there was no family-specific set to fall back FROM in the
  // first place. Only technical/behavioral/scenario actually consult
  // effectiveMap below, so only those types can genuinely have fallen back.
  // This keeps the flag (and describeCompetencyPlan()'s use of it) an
  // honest signal rather than a misleading one -- directly in the spirit of
  // "track provenance so the interview is explainable."
  const usedFallback = type !== 'hr' && !familyMap

  const ids = type === 'hr' ? HR_CORE_COMPETENCY_IDS : safeIds(effectiveMap[type])
  const competencies = ids
    .map((id) => getCompetency(id))
    .filter(Boolean)
    .map((c) => ({ ...c, depth_guidance: describeDepthGuidance(depthTier, c.label) }))
  const limited = Number.isFinite(count) && count > 0 ? competencies.slice(0, count) : competencies

  return {
    role_family: familyLabel || GENERIC_FAMILY_LABEL,
    type,
    depth_tier: depthTier,
    used_fallback_family: usedFallback,
    competencies: limited,
  }
}

// Prompt-ready summary, mirroring role-profile.js's describeRoleProfile() and
// conversation-memory.js's summarizeMemory() rendering pattern.
export function describeCompetencyPlan(plan) {
  if (!plan || !Array.isArray(plan.competencies) || !plan.competencies.length) return ''
  const tierInfo = DEPTH_TIERS.find((d) => d.tier === plan.depth_tier)
  const lines = [
    `Interview type: ${plan.type} (stay strictly within this type -- see each competency's own valid type(s) below)`,
    `Role family: ${plan.role_family}${plan.used_fallback_family ? ' (unrecognized role -- using the generalized competency set; ground further using the actual JD/resume)' : ''}`,
    `Candidate depth tier: ${tierInfo?.label || plan.depth_tier} -- ${tierInfo?.reasoningScope || ''}`,
    'Competencies to probe:',
    ...plan.competencies.map((c) => `- ${c.label} [valid for: ${c.questionTypes.join(', ')}]: ${c.description} Good evidence: ${c.goodEvidence}`),
  ]
  return lines.join('\n')
}

// -------------------------------------------------------------------------
// Defense-in-depth lint over GENERATED question text (from the AI layer),
// separate from the structural isCompetencyValidForType() check above.
// Deliberately a heuristic floor, not a perfect classifier -- matching
// conversation-memory.js's own auto-contradiction detection framing (a
// deterministic safety net under the real judgment, which stays with the AI
// generation layer's own instructions and, eventually, human review). High
// precision over high recall: every signal below is an unambiguous "tell"
// for its type, chosen to minimize false-flagging a genuinely well-formed
// question in the DECLARED type.
// -------------------------------------------------------------------------
// `say` is the plain-words form of each tell: the exact stock phrasing a question writer is asked not to use for the other
// types (foreignTypePhrases() below). tests/interview/question-generation-v2.mjs checks that every `say` is caught by its own
// pattern, so the wording the writer is shown and the check that rejects it cannot drift apart.
const CATEGORY_DRIFT_SIGNALS = {
  technical: [
    { pattern: /\bwhat (is|are) (a |an |the )?(rest\s*api|an?\s*api|http|sql|an?\s*algorithm|a\s*data structure|a\s*design pattern|a\s*microservice)\b/i, why: 'asks for a bare technical-term definition', say: 'what is a REST API' },
    { pattern: /\bdesign (a|an)\b[\s\S]{0,60}\b(system|architecture|database|api|service|pipeline)\b/i, why: 'asks the candidate to design a technical system', say: 'design a system' },
    { pattern: /\b(write|implement) (a|the) (function|query|algorithm|class)\b/i, why: 'asks for hands-on code/query authoring', say: 'write a function' },
    { pattern: /\btime complexity\b/i, why: 'asks about algorithmic complexity', say: 'time complexity' },
    { pattern: /\bhow would you (optimi[sz]e|debug|architect)\b/i, why: 'asks for a technical how-to', say: 'how would you optimise' },
  ],
  behavioral: [
    { pattern: /\btell me about a time\b/i, why: 'classic past-behavior opener', say: 'tell me about a time' },
    { pattern: /\bdescribe a time\b/i, why: 'classic past-behavior opener', say: 'describe a time' },
    { pattern: /\bgive me an example of a time\b/i, why: 'classic past-behavior opener', say: 'give me an example of a time' },
    { pattern: /\bwalk me through a situation where you\b/i, why: 'past-behavior framing', say: 'walk me through a situation where you' },
  ],
  hr: [
    { pattern: /\bwhere do you see yourself\b/i, why: 'career-trajectory question', say: 'where do you see yourself' },
    { pattern: /\bwhy (are you|do you want to) (leav|chang|appl)/i, why: 'motivation/career-change question', say: 'why are you leaving' },
    { pattern: /\bsalary expectations?\b/i, why: 'compensation question', say: 'salary expectations' },
    { pattern: /\bnotice period\b/i, why: 'logistics/HR question', say: 'notice period' },
    { pattern: /\btell me about yourself\b/i, why: 'classic HR opener', say: 'tell me about yourself' },
    { pattern: /\bwhy should we hire you\b/i, why: 'classic HR closer', say: 'why should we hire you' },
  ],
  scenario: [
    { pattern: /\bimagine (that|you)\b/i, why: 'hypothetical framing', say: 'imagine that' },
    { pattern: /\bsuppose\b/i, why: 'hypothetical framing', say: 'suppose' },
    { pattern: /\bwhat would you do if\b/i, why: 'hypothetical framing', say: 'what would you do if' },
    { pattern: /\bhow would you (handle|respond to|approach) a situation where\b/i, why: 'hypothetical framing', say: 'how would you handle a situation where' },
    { pattern: /\byou (are|have been|get) (given|assigned|handed)\b/i, why: 'hypothetical setup framing', say: 'you are given' },
  ],
}

/**
 * Lints GENERATED question text for signals it drifted into a different
 * interview type than the one it was supposed to stay within. Returns
 * {suspicious, reasons: [{foreignType, why}]} -- never throws, never
 * auto-mutates the text; a caller (the generation/follow-up layer) decides
 * whether to reject/regenerate based on this signal, per the governing
 * directive's "reject or regenerate a question if it crosses the configured
 * boundary."
 *
 * @param {string} text
 * @param {string} type - the DECLARED/intended type this question belongs to
 * @param {object} [opts]
 * @param {string[]} [opts.allowHybridWith] - other types explicitly permitted to overlap (e.g. an interview explicitly configured as a behavioral+scenario hybrid round)
 */
export function lintQuestionTextForCategoryDrift(text, type, { allowHybridWith = [] } = {}) {
  const t = String(text || '')
  if (!t.trim() || !INTERVIEW_QUESTION_TYPES.includes(type)) return { suspicious: false, reasons: [] }
  const reasons = []
  for (const otherType of INTERVIEW_QUESTION_TYPES) {
    if (otherType === type || allowHybridWith.includes(otherType)) continue
    for (const sig of CATEGORY_DRIFT_SIGNALS[otherType] || []) {
      if (sig.pattern.test(t)) reasons.push({ foreignType: otherType, why: sig.why })
    }
  }
  return { suspicious: reasons.length > 0, reasons }
}

/**
 * The stock phrasings the drift lint above treats as a tell for each OTHER interview type, as plain words a question writer
 * can be told to avoid. Measured live: the first question the writer produced for a new topic was rejected by this lint on
 * every turn ("Suppose...", "Imagine...", "Tell me about a time..." out of habit) and the rewrite cost another model call
 * of about 2.6 s in the middle of the candidate's wait. Telling the writer up front costs nothing.
 *
 * @param {string} type - the DECLARED interview type
 * @param {object} [opts]
 * @param {string[]} [opts.allowHybridWith] - types the round may overlap with (their phrasing is not listed)
 * @returns {{foreignType: string, say: string}[]} empty for an unknown type
 */
export function foreignTypePhrases(type, { allowHybridWith = [] } = {}) {
  if (!INTERVIEW_QUESTION_TYPES.includes(type)) return []
  const out = []
  for (const otherType of INTERVIEW_QUESTION_TYPES) {
    if (otherType === type || allowHybridWith.includes(otherType)) continue
    for (const sig of CATEGORY_DRIFT_SIGNALS[otherType] || []) {
      if (sig.say) out.push({ foreignType: otherType, say: sig.say })
    }
  }
  return out
}
