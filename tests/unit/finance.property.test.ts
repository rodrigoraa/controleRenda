import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { splitCents, installmentSchedule, firstDue } from "../../src/lib/ledger";
import { addMonths, dateInMonth, monthOf } from "../../src/lib/finance";
import type { Instrument } from "../../src/lib/ledger";

describe("splitCents - property tests", () => {
  it("soma das parcelas deve igualar o valor original", () => {
    fc.assert(fc.property(fc.nat(120), fc.nat(100_000_000_000), (count, amount) => {
      if (count === 0 || amount < count) return;
      const parts = splitCents(amount, count);
      expect(parts.reduce((s, v) => s + v, 0)).toBe(amount);
    }));
  });

  it("todas as parcelas diferem no máximo por 1 centavo", () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 120 }), fc.integer({ min: 1, max: 100_000_000_000 }), (count, amount) => {
      if (amount < count) return;
      const parts = splitCents(amount, count);
      const max = Math.max(...parts);
      const min = Math.min(...parts);
      expect(max - min).toBeLessThanOrEqual(1);
    }));
  });

  it("número de parcelas deve ser igual ao count", () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 120 }), fc.integer({ min: 1, max: 100_000_000_000 }), (count, amount) => {
      if (amount < count) return;
      const parts = splitCents(amount, count);
      expect(parts).toHaveLength(count);
    }));
  });

  it("deve lançar erro para count > 120", () => {
    fc.assert(fc.property(fc.integer({ min: 121, max: 1000 }), fc.integer({ min: 1, max: 100_000_000_000 }), (count, amount) => {
      expect(() => splitCents(amount, count)).toThrow("Valor insuficiente para a quantidade de parcelas.");
    }));
  });
});

describe("installmentSchedule - property tests", () => {
  it("datas de vencimento devem ser mês a mês", () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 100_000_000_000 }),
      fc.integer({ min: 1, max: 120 }),
      fc.constantFrom("2024-01-15", "2024-06-20", "2025-12-10"),
      fc.integer({ min: 1, max: 31 }),
      (amount, count, due, dueDay) => {
        if (amount < count) return;
        const schedule = installmentSchedule(amount, count, due, dueDay);
        expect(schedule).toHaveLength(count);

        const dueMonth = monthOf(due);
        for (let i = 0; i < count; i++) {
          const expectedMonth = addMonths(dueMonth, i);
          expect(monthOf(schedule[i].due)).toBe(expectedMonth);
        }
      }
    ));
  });

  it("primeira parcela deve ter a data de vencimento original", () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 100_000_000_000 }),
      fc.integer({ min: 1, max: 120 }),
      fc.constantFrom("2024-01-15", "2024-06-20"),
      fc.integer({ min: 1, max: 31 }),
      (amount, count, due, dueDay) => {
        if (amount < count) return;
        const schedule = installmentSchedule(amount, count, due, dueDay);
        expect(schedule[0].due).toBe(due);
      }
    ));
  });

  it("installment.index deve ir de 1 a count", () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 100_000_000_000 }),
      fc.integer({ min: 1, max: 120 }),
      fc.constantFrom("2024-01-15"),
      fc.integer({ min: 1, max: 31 }),
      (amount, count, due, dueDay) => {
        if (amount < count) return;
        const schedule = installmentSchedule(amount, count, due, dueDay);
        for (let i = 0; i < count; i++) {
          expect(schedule[i].installment).toEqual({ index: i + 1, count });
        }
      }
    ));
  });
});

describe("firstDue - property tests", () => {
  const cardBase: Instrument = { id: "card", name: "Cartão", kind: "card", included: true };

  it("sem closingDay: vencimento deve ser no dueDay do mês da compra ou próximo", () => {
    fc.assert(fc.property(fc.constantFrom("2024-01-01", "2024-06-15", "2025-12-31"), fc.integer({ min: 1, max: 31 }), (date, dueDay) => {
      const card = { ...cardBase, dueDay, closingDay: undefined };
      const result = firstDue(card, date);
      if (!result) return;
      const dateMonth = monthOf(date);
      const dueInDateMonth = dateInMonth(dateMonth, dueDay);
      if (date <= dueInDateMonth) {
        expect(result).toBe(dueInDateMonth);
      } else {
        expect(result).toBe(dateInMonth(addMonths(dateMonth, 1), dueDay));
      }
    }));
  });

  it("com closingDay: lógica de fechamento deve ser respeitada", () => {
    fc.assert(fc.property(
      fc.constantFrom("2024-01-01", "2024-06-15", "2025-12-31"),
      fc.integer({ min: 1, max: 31 }),
      fc.integer({ min: 1, max: 31 }),
      (date, closingDay, dueDay) => {
        const card = { ...cardBase, closingDay, dueDay };
        const result = firstDue(card, date);
        if (!result) return;
        const dateMonth = monthOf(date);
        const close = dateInMonth(dateMonth, closingDay);
        const closingMonth = date <= close ? dateMonth : addMonths(dateMonth, 1);
        const expected = dateInMonth(addMonths(closingMonth, Number(closingDay >= dueDay)), dueDay);
        expect(result).toBe(expected);
      }
    ));
  });

  it("se nextDue existe e data <= nextDay sem closingDay, usa nextDue", () => {
    fc.assert(fc.property(fc.constantFrom("2024-01-01"), fc.integer({ min: 1, max: 31 }), (date, dueDay) => {
      const nextDue = "2024-03-15";
      const card = { ...cardBase, dueDay, closingDay: undefined, nextDue };
      if (date <= nextDue) {
        expect(firstDue(card, date)).toBe(nextDue);
      }
    }));
  });
});

describe("dateInMonth / addMonths / monthOf - property tests", () => {
  it("monthOf(addMonths(month, n)) deve ser month + n meses", () => {
    fc.assert(fc.property(fc.integer({ min: 2000, max: 2099 }), fc.integer({ min: 1, max: 12 }), (year, month) => {
      const base = `${year}-${String(month).padStart(2, "0")}`;
      for (let n = -24; n <= 24; n++) {
        const result = addMonths(base, n);
        const [rYear, rMonth] = result.split("-").map(Number);
        let expectedMonth = month + n;
        let expectedYear = year;
        while (expectedMonth > 12) { expectedMonth -= 12; expectedYear++; }
        while (expectedMonth < 1) { expectedMonth += 12; expectedYear--; }
        expect(rYear).toBe(expectedYear);
        expect(rMonth).toBe(expectedMonth);
      }
    }));
  });

  it("dateInMonth deve clamp day para último dia do mês", () => {
    fc.assert(fc.property(
      fc.integer({ min: 2000, max: 2099 }),
      fc.integer({ min: 1, max: 12 }),
      fc.integer({ min: 1, max: 31 }),
      (year, month, day) => {
        const m = `${year}-${String(month).padStart(2, "0")}`;
        const result = dateInMonth(m, day);
        const [, , resultDay] = result.split("-").map(Number);
        const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
        expect(resultDay).toBeLessThanOrEqual(lastDay);
        expect(resultDay).toBeGreaterThanOrEqual(1);
      }
    ));
  });

  it("monthOf(dateInMonth(month, day)) deve retornar o mesmo mês", () => {
    fc.assert(fc.property(fc.integer({ min: 2000, max: 2099 }), fc.integer({ min: 1, max: 12 }), (year, month) => {
      const m = `${year}-${String(month).padStart(2, "0")}`;
      const result = dateInMonth(m, 15);
      expect(monthOf(result)).toBe(m);
    }));
  });
});