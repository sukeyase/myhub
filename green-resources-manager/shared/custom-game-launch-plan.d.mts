import type {
  CustomGameLaunchPlanInput,
  CustomGameLaunchPlanResult,
} from '../src/types/gameLaunchConfig.ts'
import type { CustomLaunchTemplateValidation } from '../src/types/gameLaunchTools.ts'

export function validateCustomLaunchTemplate(input: unknown): CustomLaunchTemplateValidation

export function buildCustomGameLaunchPlan(
  input: CustomGameLaunchPlanInput,
): CustomGameLaunchPlanResult
