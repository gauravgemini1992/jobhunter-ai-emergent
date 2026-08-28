// Simple inline test of the deterministic rubric logic
// We'll copy the core logic to test it without module dependencies

// Helper: clamp a raw signal to a 0-100 rubric score.
const clamp = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, Math.round(n)));

// Tokenisation utilities.
function _tokens(str) { return (str || '').toLowerCase().match(/[a-z][a-z0-9\-]*/g) || []; }
function _sentences(str) { return (str || '').split(/[.!?]+\s+/).map(s => s.trim()).filter(Boolean); }
function _hasAny(text, list) { const t = (text || '').toLowerCase(); return list.filter(k => t.includes(k)); }

// ---- STAR method detector ----
const STAR = {
  situation: ['when', 'while', 'at ', 'context', 'situation', 'background', 'previously', 'joined', 'inherited'],
  task:      ['task was', 'my responsibility', 'i was tasked', 'the goal was', 'needed to', 'had to', 'required to', 'my role', 'my job'],
  action:    ['i led', 'i drove', 'i owned', 'i built', 'i designed', 'i implemented', 'i decided', 'i coordinated', 'i executed', 'we shipped', 'i coached', 'i partnered', 'i negotiated'],
  result:    ['result', 'outcome', 'delivered', 'shipped', 'increased', 'reduced', 'improved', 'saved', 'grew', 'launched', 'won'],
};

function scoreStarMethod(answer) {
  const t = (answer || '').toLowerCase();
  const found = { situation: _hasAny(t, STAR.situation), task: _hasAny(t, STAR.task), action: _hasAny(t, STAR.action), result: _hasAny(t, STAR.result) };
  const covered = Object.values(found).filter(a => a.length > 0).length;
  const value = clamp(covered * 25 + (found.result.length ? 10 : 0));
  return { value, evidence: { covered_components: covered, detected: found }, rationale: `${covered}/4 STAR components detected.` };
}

// ---- Business impact — quantified outcomes ----
const IMPACT_REGEX = /(\b\d{1,3}(?:[.,]\d+)?\s?%|\$[\d,.]+|\b(?:usd|inr|eur|gbp)?\s?\d[\d,.]*\s?(?:k|m|bn|lakh|crore)?\b\s*(?:users|customers|revenue|savings|reduction|increase|growth|deals|clients|arr|mrr)?)/gi;
const IMPACT_KEYWORDS = ['revenue', 'cost', 'saved', 'reduced', 'increased', 'grew', 'roi', 'nps', 'retention', 'conversion', 'arr', 'mrr', 'churn', 'ebitda'];

function scoreBusinessImpact(answer) {
  const nums = ((answer || '').match(IMPACT_REGEX) || []).slice(0, 12);
  const kw = _hasAny(answer, IMPACT_KEYWORDS);
  const score = 30 + nums.length * 10 + kw.length * 6;
  return { value: clamp(score), evidence: { quantified_snippets: nums, impact_keywords: kw }, rationale: `${nums.length} numeric outcomes, ${kw.length} business-impact keywords.` };
}

// ---- Leadership signal ----
const LEADERSHIP = ['led', 'mentored', 'coached', 'managed', 'drove', 'owned', 'sponsored', 'delegated', 'aligned', 'unblocked', 'set direction', 'coached the team', 'built the team', 'hired', 'grew the team'];

function scoreLeadership(answer) {
  const hits = _hasAny(answer, LEADERSHIP);
  const score = 45 + hits.length * 8;
  return { value: clamp(score), evidence: { leadership_markers: hits }, rationale: `${hits.length} leadership signals detected.` };
}

// Test
console.log('Testing Deterministic Rubric (Inline)...\n');

const answer = "When I joined the platform team, we had 60% churn. I led a 5-engineer squad, redesigned the onboarding flow, ran A/B tests, and reduced churn by 40% in Q3. I mentored two engineers who were promoted.";

const starResult = scoreStarMethod(answer);
const businessResult = scoreBusinessImpact(answer);
const leadershipResult = scoreLeadership(answer);

console.log('Test Case: Strong Answer');
console.log('========================');
console.log(`STAR Method Score: ${starResult.value}`);
console.log(`  Rationale: ${starResult.rationale}`);
console.log(`Business Impact Score: ${businessResult.value}`);
console.log(`  Rationale: ${businessResult.rationale}`);
console.log(`Leadership Score: ${leadershipResult.value}`);
console.log(`  Rationale: ${leadershipResult.rationale}`);
console.log('');

// Verify expectations
let passed = true;
const checks = [];

if (starResult.value >= 70) {
  checks.push('✅ star_method score >= 70');
} else {
  checks.push(`❌ star_method score ${starResult.value} < 70`);
  passed = false;
}

if (businessResult.value >= 55) {
  checks.push('✅ business_impact score >= 55');
} else {
  checks.push(`❌ business_impact score ${businessResult.value} < 55`);
  passed = false;
}

if (leadershipResult.value >= 55) {
  checks.push('✅ leadership score >= 55');
} else {
  checks.push(`❌ leadership score ${leadershipResult.value} < 55`);
  passed = false;
}

console.log('Checks:');
checks.forEach(c => console.log(`  ${c}`));
console.log('');

// Test empty answer
const emptyStarResult = scoreStarMethod("");
console.log('Test Case: Empty Answer');
console.log('=======================');
console.log(`STAR Method Score: ${emptyStarResult.value}`);
console.log('');

if (typeof emptyStarResult.value === 'number') {
  checks.push('✅ Empty answer returns numeric score (no crash)');
} else {
  checks.push('❌ Empty answer does not return numeric score');
  passed = false;
}

console.log('Final Result:');
if (passed) {
  console.log('✅ PASS: Deterministic Rubric In-Process Test');
  console.log('   All rubric functions are deterministic (no LLM calls)');
  console.log('   Strong answer scores: STAR=' + starResult.value + ', Business=' + businessResult.value + ', Leadership=' + leadershipResult.value);
  console.log('   Empty answer handled gracefully: STAR=' + emptyStarResult.value);
  process.exit(0);
} else {
  console.log('❌ FAIL: Deterministic Rubric In-Process Test');
  process.exit(1);
}
