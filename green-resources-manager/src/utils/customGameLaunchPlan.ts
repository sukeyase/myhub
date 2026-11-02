import type {
  CustomGameLaunchResourceKind,
  CustomGameLaunchPlanFailure,
  CustomGameLaunchPlanInput,
  CustomGameLaunchPlanResult,
  CustomGameLaunchPlanSuccess,
} from '../types/gameLaunchConfig'
import type { CustomLaunchTemplateValidation } from '../types/gameLaunchTools'

import * as sharedCustomLaunch from '../../shared/custom-game-launch-plan.mjs'

export type {
  CustomGameLaunchResourceKind,
  CustomGameLaunchPlanErrorCode,
  CustomGameLaunchPlanFailure,
  CustomGameLaunchPlanInput,
  CustomGameLaunchPlanResult,
  CustomGameLaunchPlanSuccess,
} from '../types/gameLaunchConfig'
export type { CustomLaunchTemplateValidation } from '../types/gameLaunchTools'

export function validateCustomLaunchTemplate(input: unknown): CustomLaunchTemplateValidation {
  return sharedCustomLaunch.validateCustomLaunchTemplate(input)
}

/** The renderer preview and Electron spawn path use this same deterministic planner. */
export function buildCustomGameLaunchPlan(input: CustomGameLaunchPlanInput): CustomGameLaunchPlanResult {
  return sharedCustomLaunch.buildCustomGameLaunchPlan(input)
}
