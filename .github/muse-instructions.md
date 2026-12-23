# Examora UI implementation rules
- design/examora-design-file.html is the visual source of truth. Match its labelled frames exactly: layout, spacing, type scale, colours, radii, components and states.
- Do not redesign, do not introduce new colours, fonts, gradients, glassmorphism, or features not in the design file.
- Preserve all existing backend APIs, auth logic, data models, env vars and business logic. This is a frontend presentation refactor wired to existing functionality.
- Build reusable components (buttons, fields, exam cards, status labels, bottom nav, empty/error states) before building screens.
- Mobile-first. Check every screen at 390x844 and desktop width.
- After each phase, run the build/lint/tests and fix errors before continuing.
