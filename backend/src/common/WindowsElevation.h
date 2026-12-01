/* MoonlightWeb — Copyright (C) 2026 Bruno Martin. GPLv3. */
#pragma once

namespace mw::elevation {

// Only the desktop server requests elevation. Utility commands and worker
// protocols must keep the token and pipes supplied by their caller.
bool required(int argc, char** argv, bool elevated, bool supervised);

// Relaunch this executable through the Windows consent dialog, preserving the
// Unicode arguments and working directory. Returns an exit code for the parent;
// cancellation never falls through to an unelevated server. Windows only.
int relaunch();

} // namespace mw::elevation
