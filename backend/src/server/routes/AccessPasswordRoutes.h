/* MoonlightWeb — Copyright (C) 2026 Bruno Martin. GPLv3. */
#pragma once

class RestRouter;
class AuthManager;
class AppSettings;

void registerAccessPasswordRoutes(RestRouter& router, AuthManager& auth, AppSettings& settings);
