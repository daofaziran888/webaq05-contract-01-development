import * as clause from './clause'
import * as risk from './risk'
import * as revision from './revision'
import * as diff from './diff'
import * as party from './party'
import * as approval from './approval'
import * as template from './template'
import * as negotiation from './negotiation'
import * as signing from './signing'
import * as archive from './archive'
import * as amend from './amend'
import * as expiry from './expiry'
import * as dispute from './dispute'
import * as witness from './witness'
import * as compliance from './compliance'
import * as seal from './seal'
import * as handover from './handover'
import * as summary from './summary'

const DOMAINS = {
  clause,
  risk,
  revision,
  diff,
  party,
  approval,
  template,
  negotiation,
  signing,
  archive,
  amend,
  expiry,
  dispute,
  witness,
  compliance,
  seal,
  handover,
  summary,
}

export function domainFor(key: string) {
  const domain = DOMAINS[key as keyof typeof DOMAINS]
  if (!domain) throw new Error(`没有登记名为 ${key} 的本地领域模块`)
  return domain
}
