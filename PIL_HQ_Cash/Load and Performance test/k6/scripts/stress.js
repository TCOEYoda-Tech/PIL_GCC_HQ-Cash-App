// ============================================================
//  HQ Cash Application — Stress Test
//  Purpose : Find how the app behaves beyond normal expected load
//  VUs     : ramps to 50
//  Duration: ~6 minutes (1m ramp-up, 4m hold, 1m ramp-down)
//  Run     : k6 run scripts/stress.js
// ============================================================
import { THRESHOLDS } from '../config/config.js';
import { runJourney } from './journey.js';

export const options = {
  stages: [
    { duration: '1m', target: 50 },
    { duration: '4m', target: 50 },
    { duration: '1m', target: 0 },
  ],
  thresholds: {
    ...THRESHOLDS,
    success_rate: ['rate>0.90'],
  },
  tags: { testType: 'stress', appName: 'HQ-Cash-Application' },
};

export default function () {
  runJourney();
}

export function handleSummary(data) {
  const p95 = data.metrics.http_req_duration?.values?.['p(95)'];
  const errRate = data.metrics.http_req_failed?.values?.rate;
  const passed = (errRate ?? 1) < 0.05;

  console.log('\n========================================');
  console.log('  HQ CASH APPLICATION — STRESS TEST SUMMARY');
  console.log('========================================');
  console.log(`  Status          : ${passed ? 'PASSED' : 'FAILED'}`);
  console.log(`  p95 Duration    : ${p95 ? p95.toFixed(0) + ' ms' : 'N/A'}`);
  console.log(`  Error Rate      : ${errRate !== undefined ? (errRate * 100).toFixed(2) + '%' : '0%'}`);
  console.log('========================================\n');

  return {
    './results/json/stress_results.json': JSON.stringify(data, null, 2),
  };
}
