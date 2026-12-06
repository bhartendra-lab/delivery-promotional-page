import { forwardRef, type ButtonHTMLAttributes } from "react";
import { buttonClass, type ButtonSize, type ButtonVariant } from "./button-class";

export { buttonClass };
export type { ButtonSize, ButtonVariant };

/**
 * The dashboard's one button. Three looks and five heights; the label size
 * follows the height, so a 40px button always has a 14px label and every
 * button shares the 10px control radius and the keyboard focus ring.
 *
 *   <Button onClick={save}>Save changes</Button>
 *   <Button variant="secondary" size="sm" onClick={close}>Cancel</Button>
 *
 * `className` adds layout (w-full, flex-1, mt-4, sm:… overrides). A class in
 * the same group as a default (px-, gap-, font-weight, justify-, rounded-)
 * replaces that default instead of fighting it. For a <Link> or <a> that must
 * look like a button, use `buttonClass(...)` on it.
 */

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", className, type = "button", ...rest },
  ref,
) {
  return <button ref={ref} type={type} className={buttonClass({ variant, size, className })} {...rest} />;
});
