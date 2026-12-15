import { levelStatusStyle } from '../ui/colors'
import { findState, type StateOption } from './api'

export function CustomerLevel({ value, catalog }: { value: string; catalog: StateOption[] }) {
  if (!value) return null
  const option = findState(catalog, 'customer_level', value)
  const code = option?.code ?? value
  const label = option?.label ?? value
  return <span className="customer-status" data-status="level" data-value={code}
    title={'客户等级 · ' + label} style={levelStatusStyle(code)}>{label}</span>
}
