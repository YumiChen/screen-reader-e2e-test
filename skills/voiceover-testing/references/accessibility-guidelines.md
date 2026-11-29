# Accessibility expectations and fixes

Typical VoiceOver (Safari, English, default verbosity) output. **Validate on your worker before you rely on it.**

| Element | Typical announcement | Common defect → what VoiceOver says | Fix |
|---|---|---|---|
| Labelled text input | `Email address, edit text` | No label → `edit text` or just the placeholder | `<label for>` or `aria-labelledby` |
| Required input | `…, required, edit text` | Required only by asterisk → no "required" | `required` / `aria-required="true"` |
| Invalid input | `…, invalid data, edit text` plus the error text | Error not linked → error never read | `aria-invalid="true"` + `aria-describedby` → error id |
| Password | `Password, secure edit text` | | `type="password"` |
| Button | `Sign in, button` | `<div onclick>` → `Sign in` (no role, not focusable) | Use `<button>` |
| Link | `Home, link` / `Home, current page, link` | Generic "Click here" | Descriptive text; `aria-current="page"` |
| Heading | `Products, heading level 2` | Styled `<div>` → plain text | `<h1>`–`<h6>`, logical order |
| Landmark | `Main, navigation` / `main` | Missing | `<nav aria-label>`, `<main>`, `<header>`, `<footer>` |
| Image | `Company logo, image` | No alt → `image` or file name | Meaningful `alt`, or `alt=""` if decorative |
| Checkbox | `Accept terms, unticked, tickbox` (en-GB) | Custom div → no state | `<input type=checkbox>` or `role=checkbox` + `aria-checked` |
| Expandable | `Menu, collapsed, button` | No state | `aria-expanded` |
| Modal dialog | Title read on open, e.g. `Sign-in help, web dialog` | Focus stays behind → nothing new announced | `<dialog>.showModal()` or `role=dialog aria-modal=true`, move focus in, return focus on close |
| Live region | Text read after the update | Not announced | `aria-live="polite"` / `role="status"`/`alert`; region must exist before the update |
| Form error summary | `There are 2 errors…` | | `role="alert"` container, focus first invalid field |

## Diagnosing a failed assertion

1. **Was anything captured?** `announcement: null` → environment problem, not a page defect.
2. **Did the cursor reach the element?** Check `data.visited` from `find_element`. If the label never appears, the element probably has no accessible name.
3. **Is the wording just different?** "secure edit text" vs "secure text field" is an expectation problem; update the scenario.
4. **Is the role/state wrong or missing?** That's a product defect. Cite the WCAG criterion (1.1.1 Non-text content, 1.3.1 Info and relationships, 2.4.6 Headings and labels, 3.3.1 Error identification, 4.1.2 Name, role, value, 4.1.3 Status messages).
