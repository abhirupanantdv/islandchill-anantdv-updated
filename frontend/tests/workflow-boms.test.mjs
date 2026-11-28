import assert from 'node:assert/strict';
import test from 'node:test';

function computeActiveBomItems(bomList, erpItems = []) {
  if (!bomList || bomList.length === 0) return [];

  // Filter BOMs where is_active is 1/true AND is_default is 1/true
  let activeBoms = (bomList || []).filter(b =>
    (b.is_active === 1 || b.is_active === true || b.active === 1 || b.active === true || b.is_active === undefined) &&
    (b.is_default === 1 || b.is_default === true || b.isDefault === true || b.is_default === undefined)
  );

  // Fallback: If no default BOMs matched, show all active BOMs
  if (activeBoms.length === 0) {
    activeBoms = (bomList || []).filter(b =>
      b.is_active === 1 || b.is_active === true || b.active === 1 || b.active === true || b.is_active === undefined
    );
  }

  return activeBoms.map(bom => {
    const fgCode = (bom.item || bom.itemCode || bom.name || '').trim();
    const fgName = (bom.productName || bom.item_name || fgCode).trim();

    const matchedErpItem = (erpItems || []).find(i => {
      const iCode = (i.code || i.item_code || i.name || '').toLowerCase().trim();
      const iName = (i.name || i.item_name || '').toLowerCase().trim();
      const targetCode = fgCode.toLowerCase();
      const targetName = fgName.toLowerCase();
      return iCode === targetCode || iName === targetName || (targetCode && iCode.includes(targetCode)) || (targetName && iName.includes(targetName));
    });

    return {
      bomId: bom.id || bom.name,
      bomName: bom.name || bom.id,
      code: fgCode,
      name: fgName || matchedErpItem?.name || fgCode,
      itemGroup: matchedErpItem?.itemGroup || matchedErpItem?.item_group || 'Finished Goods',
      image: bom.image || matchedErpItem?.image || null,
      stock: matchedErpItem?.stock || 0,
      unit: bom.unit || 'Box',
      quantity: bom.quantity || 1,
      is_active: bom.is_active || 1
    };
  });
}

test('WorkflowTab computes active BOM items from backend response with isDefault: true', () => {
  const mockBoms = [
    {
      id: 'BOM-Crush Cola 2.5L-001',
      name: 'BOM-Crush Cola 2.5L-001',
      productName: 'Crush Cola 2.5L',
      item: 'Crush Cola 2.5L',
      active: 1,
      is_active: 1,
      isDefault: true,
      quantity: 1.0,
      unit: 'Box'
    },
    {
      id: 'BOM-Crush Fruit Cocktail 2.5L-002',
      name: 'BOM-Crush Fruit Cocktail 2.5L-002',
      productName: 'Crush Fruit Cocktail 2.5L',
      item: 'Crush Fruit Cocktail 2.5L',
      active: 1,
      is_active: 1,
      isDefault: true,
      quantity: 1.0,
      unit: 'Box'
    }
  ];

  const items = computeActiveBomItems(mockBoms, []);
  assert.equal(items.length, 2);
  assert.equal(items[0].code, 'Crush Cola 2.5L');
  assert.equal(items[1].code, 'Crush Fruit Cocktail 2.5L');
});

test('WorkflowTab falls back gracefully to active BOMs if is_default is not flagged', () => {
  const mockBoms = [
    {
      id: 'BOM-Special-Brew-001',
      name: 'BOM-Special-Brew-001',
      item: 'Special Brew',
      is_active: 1,
      is_default: 0,
      isDefault: false
    }
  ];

  const items = computeActiveBomItems(mockBoms, []);
  assert.equal(items.length, 1);
  assert.equal(items[0].code, 'Special Brew');
});

test('WorkflowTab handles empty BOM list by returning empty array without throwing', () => {
  assert.deepEqual(computeActiveBomItems([]), []);
  assert.deepEqual(computeActiveBomItems(null), []);
  assert.deepEqual(computeActiveBomItems(undefined), []);
});
