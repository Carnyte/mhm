// Modules load when they're first used (metro.config.js), except these: they register something as they load, which has to
// be there from the start. Imported bare, first thing, by src/app/_layout.tsx.

// The lock screen's buttons, and listening places that follow renumbered chapters.
import './audio/player';
// iOS's background task.
import './features/updates';
// The login, as the bridge's cookies tell it.
import './state/session';
