import { recipe, row } from '../lib/testing';
import { Fields, fromRow, isSameValue, rowKeyOf, toRow } from './tables';

describe('tables', () => {
    it('every kind of item comes back from its row as the same item', () => {
        const items: [string, Fields][] = [
            ['recipe#soup', { ...recipe('soup', [row('egg', '3')], { steps: ['Boil.'] }) }],
            ['ingredient#egg', { name: 'egg', stock: [{ id: 'a', qty: '12' }] }],
            ['meal#m', { id: 'm', takeout: 'Pizza', scale: 1 }],
            ['tick#2026-12-28#egg', { cycle: '2026-12-28', line: 'egg', amount: '12' }],
            ['extra#2026-12-28#x', { cycle: '2026-12-28', id: 'x', name: 'Foil' }],
            ['settings', { cycleStart: '2026-12-28' }],
            ['day#2026-12-30', { cook: false }],
            ['suggestion#2026-12-28', { days: { m: null } }],
        ];
        for (const [sk, data] of items) {
            const { table, row: stored } = toRow(sk, 7, data);
            expect(fromRow(table, stored)).toEqual({ sk, v: 7, data });
        }
        expect(rowKeyOf('settings').key).toEqual({ id: 'household' });
    });

    it('order and blank fields make no difference when comparing', () => {
        expect(isSameValue({ a: 1, b: [{ c: '' }] }, { b: [{}], a: 1 })).toBe(true);
        expect(isSameValue(null, [])).toBe(true);
        expect(isSameValue([1, 2], [2, 1])).toBe(false);
        expect(isSameValue(0, undefined)).toBe(false);
        expect(isSameValue(false, undefined)).toBe(false);
    });
});
