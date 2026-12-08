export const BURGER_INGREDIENTS: { id: string; label: string; detail: string }[]
export const DEFAULT_QUANTITIES: Record<string, number>
export function prepareBurgerEditor(scene: unknown): unknown
export function updateBurgerEditor(scene: unknown, state: unknown, delta: number, reducedMotion?: boolean): boolean
export function getBurgerPhysicsState(scene: unknown): { sleeping: boolean; time: number; elapsed: number; speed: number; penetration: number; touching: number; bunTouching: number; contacts: number } | null
