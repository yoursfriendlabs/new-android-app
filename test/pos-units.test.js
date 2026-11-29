import test from 'node:test';
import assert from 'node:assert/strict';

import {
  changeCartUnit,
  listedUnitPrice,
  primaryQuantity,
  reservedPrimary,
  toCartLine,
} from '../src/features/pos/lib/cart-line.ts';
import { absoluteMediaUrl, uploadKind } from '../src/shared/lib/upload-files.ts';
import { findLineProblem, applyUnitTypeToLine, emptyLine } from '../src/features/services/lib/service-items.ts';

const box = {
  id: 'p1',
  name: 'Tea',
  primaryUnit: 'Box',
  secondaryUnit: 'Piece',
  secondaryConversionRate: 12,
  salePrice: 1200,
  secondarySalePrice: 100,
  stockOnHand: 1,
  itemType: 'goods',
};

test('secondary price uses the listed piece price', () => {
  assert.equal(listedUnitPrice(box, 'secondary'), 100);
  const line = changeCartUnit(toCartLine(box), 'secondary');
  assert.equal(line.unitPrice, 100);
  assert.equal(line.unit, 'Piece');
});

test('one box and twelve pieces use the same stock pool', () => {
  const boxLine = toCartLine(box, 1);
  const pieceLine = changeCartUnit({ ...toCartLine(box, 12), unitType: 'primary' }, 'secondary');
  pieceLine.quantity = 12;
  const used = reservedPrimary([boxLine], box.id) + primaryQuantity(pieceLine);
  assert.equal(used, 2);
  assert.ok(used > box.stockOnHand);
});

test('a line with no price cannot be saved', () => {
  const line = applyUnitTypeToLine(
    { ...emptyLine('part'), productId: 'p1', productName: 'Tea', description: 'Tea' },
    'secondary',
    { ...box, secondarySalePrice: 0, salePrice: 0, secondaryConversionRate: 12 },
  );
  assert.equal(line.unitPrice, 0);
  assert.match(findLineProblem([line]) || '', /price/i);
});

test('a relative upload url keeps the api host', () => {
  assert.equal(absoluteMediaUrl('/files/a.jpg', 'https://api.pasalmanager.com'), 'https://api.pasalmanager.com/files/a.jpg');
  assert.equal(uploadKind('photo.heic'), 'image');
  assert.equal(uploadKind('notes.txt'), 'other');
});
