import assert from 'node:assert/strict';
import {
  getReorderPoint,
  isBelowReorderPoint,
  dispatchStockThresholdAlert,
} from '../src/utils/desktopNotification';

console.log('Running OmniStock Reorder Point Desktop Alert Tests...');

// 1. Default 25% reorder point calculation
assert.equal(
  getReorderPoint({ currentStock: 50, maxStock: 100 }),
  25,
  'Default reorderPoint should be 25% of maxStock'
);
assert.equal(
  getReorderPoint({ currentStock: 1, maxStock: 2 }),
  1,
  'Default reorderPoint should be at least 1 unit'
);

// 2. Explicit reorderPoint threshold respected
assert.equal(
  getReorderPoint({ currentStock: 30, maxStock: 100, reorderPoint: 40 }),
  40,
  'Explicit reorderPoint should override 25% fallback'
);

// 3. Threshold breach detection
assert.equal(
  isBelowReorderPoint({ currentStock: 26, maxStock: 100, reorderPoint: 25 }),
  false,
  'Stock above reorderPoint should not trigger alert'
);
assert.equal(
  isBelowReorderPoint({ currentStock: 25, maxStock: 100, reorderPoint: 25 }),
  true,
  'Stock at reorderPoint should trigger alert'
);
assert.equal(
  isBelowReorderPoint({ currentStock: 10, maxStock: 100, reorderPoint: 25 }),
  true,
  'Stock below reorderPoint should trigger alert'
);

// 4. Alert dispatch, cooldown suppression, further drop escalation, and critical severity
const testSku = `TEST-SKU-${Date.now()}`;
const firstAlert = dispatchStockThresholdAlert({
  id: 't-1',
  sku: testSku,
  name: 'Test Olive Oil',
  currentStock: 20,
  maxStock: 100,
  reorderPoint: 25,
  unit: 'bottles',
});
assert.ok(firstAlert, 'Initial breach should dispatch alert payload');
assert.equal(firstAlert.deficit, 5);
assert.equal(firstAlert.severity, 'warning');

const duplicateAlert = dispatchStockThresholdAlert({
  id: 't-1',
  sku: testSku,
  name: 'Test Olive Oil',
  currentStock: 20,
  maxStock: 100,
  reorderPoint: 25,
  unit: 'bottles',
});
assert.equal(duplicateAlert, null, 'Immediate duplicate at same stock level should be throttled');

const droppedFurtherAlert = dispatchStockThresholdAlert({
  id: 't-1',
  sku: testSku,
  name: 'Test Olive Oil',
  currentStock: 0,
  maxStock: 100,
  reorderPoint: 25,
  unit: 'bottles',
});
assert.ok(droppedFurtherAlert, 'Further stock decrease during cooldown should re-trigger alert');
assert.equal(droppedFurtherAlert.severity, 'critical', 'Zero stock should escalate severity to critical');
assert.equal(droppedFurtherAlert.deficit, 25);

console.log('All reorder alert tests passed!');
