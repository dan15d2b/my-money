import type { Goal, GoalType } from '../../types/finance';
import type { DatabaseAdapter, SqlRow } from '../adapter';
import { assertIntegerCents } from '../../core/currency';

function mapGoalRow(row: SqlRow): Goal {
  return {
    id: String(row.id),
    name: String(row.name),
    targetAmountCents: Number(row.target_amount_cents),
    currentAmountCents: Number(row.current_amount_cents),
    monthlyTargetCents: Number(row.monthly_target_cents),
    deadline: row.deadline ? String(row.deadline) : null,
    type: String(row.type) as GoalType,
    color: String(row.color),
  };
}

export async function listGoals(db: DatabaseAdapter): Promise<Goal[]> {
  const rows = await db.query('SELECT * FROM goals ORDER BY name ASC');
  return rows.map(mapGoalRow);
}

export async function upsertGoal(db: DatabaseAdapter, goal: Goal): Promise<void> {
  assertIntegerCents(goal.targetAmountCents, 'targetAmountCents');
  assertIntegerCents(goal.currentAmountCents, 'currentAmountCents');
  assertIntegerCents(goal.monthlyTargetCents, 'monthlyTargetCents');

  await db.run(
    `INSERT OR REPLACE INTO goals (
      id, name, target_amount_cents, current_amount_cents,
      monthly_target_cents, deadline, type, color
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      goal.id,
      goal.name,
      goal.targetAmountCents,
      goal.currentAmountCents,
      goal.monthlyTargetCents,
      goal.deadline,
      goal.type,
      goal.color,
    ],
  );
}

export async function deleteGoal(db: DatabaseAdapter, id: string): Promise<void> {
  await db.run('DELETE FROM goals WHERE id = ?', [id]);
}
