// Test the deterministic rubric in-process using Node.js
// We need to use a simpler approach - just verify the function works
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

// Load the rubrics module directly
const rubrics = await import('./services/interview/rubrics.js');
const { evaluateAnswerRubric } = rubrics;

console.log('Testing Deterministic Rubric...\n');

// Test case 1: Strong answer
const answer = "When I joined the platform team, we had 60% churn. I led a 5-engineer squad, redesigned the onboarding flow, ran A/B tests, and reduced churn by 40% in Q3. I mentored two engineers who were promoted.";
const expectedTopics = ["onboarding", "churn", "A/B tests"];

try {
  const result = evaluateAnswerRubric({ answer, expectedTopics });
  
  console.log('Test Case 1: Strong Answer');
  console.log('============================');
  console.log(`Overall Score: ${result.overall_score}`);
  console.log(`STAR Method Score: ${result.scores.star_method.value}`);
  console.log(`Business Impact Score: ${result.scores.business_impact.value}`);
  console.log(`Leadership Score: ${result.scores.leadership.value}`);
  console.log(`Engine: ${result.engine}`);
  console.log('');
  
  // Verify expectations
  let passed = true;
  const checks = [];
  
  if (result.overall_score >= 60 && result.overall_score <= 100) {
    checks.push('✅ overall_score in range [60, 100]');
  } else {
    checks.push(`❌ overall_score ${result.overall_score} not in range [60, 100]`);
    passed = false;
  }
  
  if (result.scores.star_method.value >= 70) {
    checks.push('✅ star_method score >= 70');
  } else {
    checks.push(`❌ star_method score ${result.scores.star_method.value} < 70`);
    passed = false;
  }
  
  if (result.scores.business_impact.value >= 55) {
    checks.push('✅ business_impact score >= 55');
  } else {
    checks.push(`❌ business_impact score ${result.scores.business_impact.value} < 55`);
    passed = false;
  }
  
  if (result.scores.leadership.value >= 55) {
    checks.push('✅ leadership score >= 55');
  } else {
    checks.push(`❌ leadership score ${result.scores.leadership.value} < 55`);
    passed = false;
  }
  
  if (result.engine === 'deterministic-rubric-v1') {
    checks.push('✅ engine === "deterministic-rubric-v1"');
  } else {
    checks.push(`❌ engine is "${result.engine}", expected "deterministic-rubric-v1"`);
    passed = false;
  }
  
  console.log('Checks:');
  checks.forEach(c => console.log(`  ${c}`));
  console.log('');
  
  // Test case 2: Empty answer
  console.log('Test Case 2: Empty Answer');
  console.log('==========================');
  const resultEmpty = evaluateAnswerRubric({ answer: "", expectedTopics });
  console.log(`Overall Score: ${resultEmpty.overall_score}`);
  console.log(`Engine: ${resultEmpty.engine}`);
  console.log('');
  
  if (typeof resultEmpty.overall_score === 'number') {
    checks.push('✅ Empty answer returns numeric overall_score (no crash)');
  } else {
    checks.push('❌ Empty answer does not return numeric overall_score');
    passed = false;
  }
  
  console.log('Final Result:');
  if (passed) {
    console.log('✅ PASS: Deterministic Rubric In-Process Test');
    process.exit(0);
  } else {
    console.log('❌ FAIL: Deterministic Rubric In-Process Test');
    process.exit(1);
  }
  
} catch (error) {
  console.error('❌ FAIL: Error during test');
  console.error(error);
  process.exit(1);
}
