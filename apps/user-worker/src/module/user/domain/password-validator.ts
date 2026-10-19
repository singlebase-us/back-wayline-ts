export const passwordLength = {
  min: 5,
  max: 32,
} as const;

export interface PasswordValidator {
  isValid(password: string): boolean;
}
