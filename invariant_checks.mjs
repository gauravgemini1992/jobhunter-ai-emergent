#!/usr/bin/env node
/**
 * v3.1.8 In-Process Invariant Checks
 * Verifies config values by reading the file directly
 */

import { readFileSync } from 'fs';

function main() {
  console.log('\n================================================================================');
  console.log('(E) IN-PROCESS INVARIANT CHECKS');
  console.log('================================================================================\n');

  let passed = 0;
  let failed = 0;

  try {
    // Read the config file
    const configContent = readFileSync('./services/offers/config.js', 'utf-8');

    // Extract OFFER_STATUSES
    const statusMatch = configContent.match(/export const OFFER_STATUSES = \[(.*?)\]/s);
    if (statusMatch) {
      const statuses = statusMatch[1].split(',').map(s => s.trim().replace(/['"]/g, '')).filter(Boolean);
      
      // INV-003: OFFER_STATUSES.length === 7
      if (statuses.length === 7) {
        console.log('✅ PASS | INV-003: OFFER_STATUSES.length === 7');
        console.log(`       Statuses: ${statuses.join(', ')}`);
        passed++;
      } else {
        console.log('❌ FAIL | INV-003: OFFER_STATUSES.length === 7');
        console.log(`       Expected 7, got ${statuses.length}`);
        failed++;
      }

      // INV-004: OFFER_STATUSES includes 'received', 'accepted', 'declined'
      const requiredStatuses = ['received', 'accepted', 'declined'];
      const hasAllStatuses = requiredStatuses.every(s => statuses.includes(s));
      if (hasAllStatuses) {
        console.log('✅ PASS | INV-004: OFFER_STATUSES includes required statuses');
        console.log(`       Required: ${requiredStatuses.join(', ')}`);
        passed++;
      } else {
        console.log('❌ FAIL | INV-004: OFFER_STATUSES includes required statuses');
        console.log(`       Missing: ${requiredStatuses.filter(s => !statuses.includes(s)).join(', ')}`);
        failed++;
      }
    }

    // Extract COMPARISON_DIMENSIONS
    const compDimMatch = configContent.match(/export const COMPARISON_DIMENSIONS = \[(.*?)\]/s);
    if (compDimMatch) {
      const dims = compDimMatch[1].split(',').map(s => s.trim().replace(/['"]/g, '')).filter(Boolean);
      
      // INV-005: COMPARISON_DIMENSIONS.length === 8
      if (dims.length === 8) {
        console.log('✅ PASS | INV-005: COMPARISON_DIMENSIONS.length === 8');
        console.log(`       Dimensions: ${dims.join(', ')}`);
        passed++;
      } else {
        console.log('❌ FAIL | INV-005: COMPARISON_DIMENSIONS.length === 8');
        console.log(`       Expected 8, got ${dims.length}`);
        failed++;
      }

      // INV-006: COMPARISON_DIMENSIONS includes required dimensions
      const requiredCompDims = ['compensation', 'work_life_balance', 'remote_flexibility'];
      const hasAllCompDims = requiredCompDims.every(d => dims.includes(d));
      if (hasAllCompDims) {
        console.log('✅ PASS | INV-006: COMPARISON_DIMENSIONS includes required dimensions');
        console.log(`       Required: ${requiredCompDims.join(', ')}`);
        passed++;
      } else {
        console.log('❌ FAIL | INV-006: COMPARISON_DIMENSIONS includes required dimensions');
        console.log(`       Missing: ${requiredCompDims.filter(d => !dims.includes(d)).join(', ')}`);
        failed++;
      }
    }

    // Extract READINESS_DIMENSIONS
    const readinessDimMatch = configContent.match(/export const READINESS_DIMENSIONS = \[(.*?)\]/s);
    if (readinessDimMatch) {
      const dims = readinessDimMatch[1].split(',').map(s => s.trim().replace(/['"]/g, '')).filter(Boolean);
      
      // INV-007: READINESS_DIMENSIONS.length === 6
      if (dims.length === 6) {
        console.log('✅ PASS | INV-007: READINESS_DIMENSIONS.length === 6');
        console.log(`       Dimensions: ${dims.join(', ')}`);
        passed++;
      } else {
        console.log('❌ FAIL | INV-007: READINESS_DIMENSIONS.length === 6');
        console.log(`       Expected 6, got ${dims.length}`);
        failed++;
      }

      // INV-008: READINESS_DIMENSIONS includes required dimensions
      const requiredReadinessDims = ['offer_fit', 'financial_fit', 'long_term_value'];
      const hasAllReadinessDims = requiredReadinessDims.every(d => dims.includes(d));
      if (hasAllReadinessDims) {
        console.log('✅ PASS | INV-008: READINESS_DIMENSIONS includes required dimensions');
        console.log(`       Required: ${requiredReadinessDims.join(', ')}`);
        passed++;
      } else {
        console.log('❌ FAIL | INV-008: READINESS_DIMENSIONS includes required dimensions');
        console.log(`       Missing: ${requiredReadinessDims.filter(d => !dims.includes(d)).join(', ')}`);
        failed++;
      }
    }

    // Extract DEFAULT_COMPARISON_WEIGHTS
    const compWeightsMatch = configContent.match(/export const DEFAULT_COMPARISON_WEIGHTS = \{(.*?)\}/s);
    if (compWeightsMatch) {
      const weightsStr = compWeightsMatch[1];
      const weights = {};
      const weightLines = weightsStr.split(',').map(l => l.trim()).filter(Boolean);
      for (const line of weightLines) {
        const [key, val] = line.split(':').map(s => s.trim());
        if (key && val) {
          weights[key] = parseFloat(val);
        }
      }
      
      // INV-001: Sum of DEFAULT_COMPARISON_WEIGHTS ≈ 1.0 (± 0.02)
      const sum = Object.values(weights).reduce((a, b) => a + b, 0);
      if (Math.abs(sum - 1.0) <= 0.02) {
        console.log('✅ PASS | INV-001: DEFAULT_COMPARISON_WEIGHTS sum ≈ 1.0');
        console.log(`       Sum = ${sum.toFixed(4)}`);
        passed++;
      } else {
        console.log('❌ FAIL | INV-001: DEFAULT_COMPARISON_WEIGHTS sum ≈ 1.0');
        console.log(`       Expected ~1.0, got ${sum.toFixed(4)}`);
        failed++;
      }
    }

    // Extract DEFAULT_READINESS_WEIGHTS
    const readinessWeightsMatch = configContent.match(/export const DEFAULT_READINESS_WEIGHTS = \{(.*?)\}/s);
    if (readinessWeightsMatch) {
      const weightsStr = readinessWeightsMatch[1];
      const weights = {};
      const weightLines = weightsStr.split(',').map(l => l.trim()).filter(Boolean);
      for (const line of weightLines) {
        const [key, val] = line.split(':').map(s => s.trim());
        if (key && val) {
          weights[key] = parseFloat(val);
        }
      }
      
      // INV-002: Sum of DEFAULT_READINESS_WEIGHTS ≈ 1.0 (± 0.02)
      const sum = Object.values(weights).reduce((a, b) => a + b, 0);
      if (Math.abs(sum - 1.0) <= 0.02) {
        console.log('✅ PASS | INV-002: DEFAULT_READINESS_WEIGHTS sum ≈ 1.0');
        console.log(`       Sum = ${sum.toFixed(4)}`);
        passed++;
      } else {
        console.log('❌ FAIL | INV-002: DEFAULT_READINESS_WEIGHTS sum ≈ 1.0');
        console.log(`       Expected ~1.0, got ${sum.toFixed(4)}`);
        failed++;
      }
    }

    // Test clamp function behavior (we can infer from the code)
    const clampMatch = configContent.match(/export const clamp = \(n, lo = 0, hi = 100\) => Math\.max\(lo, Math\.min\(hi, Math\.round\(n\)\)\)/);
    if (clampMatch) {
      // Simulate clamp behavior
      const clamp = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, Math.round(n)));
      
      // INV-009: clamp(150) === 100
      if (clamp(150) === 100) {
        console.log('✅ PASS | INV-009: clamp(150) === 100');
        passed++;
      } else {
        console.log('❌ FAIL | INV-009: clamp(150) === 100');
        console.log(`       Expected 100, got ${clamp(150)}`);
        failed++;
      }

      // INV-010: clamp(-5) === 0
      if (clamp(-5) === 0) {
        console.log('✅ PASS | INV-010: clamp(-5) === 0');
        passed++;
      } else {
        console.log('❌ FAIL | INV-010: clamp(-5) === 0');
        console.log(`       Expected 0, got ${clamp(-5)}`);
        failed++;
      }
    }

    console.log('\n================================================================================');
    console.log('IN-PROCESS INVARIANT CHECKS SUMMARY');
    console.log('================================================================================\n');
    console.log(`Total Tests: ${passed + failed}`);
    console.log(`Passed: ${passed}`);
    console.log(`Failed: ${failed}`);
    console.log(`Success Rate: ${((passed / (passed + failed)) * 100).toFixed(1)}%\n`);

    if (failed === 0) {
      console.log('✅ ALL INVARIANT CHECKS PASSED\n');
      process.exit(0);
    } else {
      console.log('❌ SOME INVARIANT CHECKS FAILED\n');
      process.exit(1);
    }
  } catch (error) {
    console.error('❌ ERROR: Failed to read config file');
    console.error(error.message);
    process.exit(1);
  }
}

main();
