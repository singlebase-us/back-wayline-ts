export interface DeveloperEligibility {
  allAssignable(developerProfileIds: string[]): Promise<boolean>;
}
