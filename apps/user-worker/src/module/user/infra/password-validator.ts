import {
  passwordLength,
  type PasswordValidator as PasswordValidatorContract,
} from "../domain/password-validator";

export class PasswordValidator implements PasswordValidatorContract {
  isValid(password: string): boolean {
    return password.length >= passwordLength.min && password.length <= passwordLength.max;
  }
}
