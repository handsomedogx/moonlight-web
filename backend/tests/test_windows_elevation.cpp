/* MoonlightWeb — Copyright (C) 2026 Bruno Martin. GPLv3. */
#include "test_framework.h"
#include "common/WindowsElevation.h"

#include <string>
#include <vector>
#include <initializer_list>

namespace {
bool needsElevation(std::initializer_list<const char*> args, bool elevated = false,
                    bool supervised = false)
{
    std::vector<std::string> words{"MoonlightWeb.exe"};
    for (const auto* arg : args)
        words.emplace_back(arg);
    std::vector<char*> argv;
    for (auto& word : words)
        argv.push_back(word.data());
    return mw::elevation::required(static_cast<int>(argv.size()), argv.data(), elevated,
                                   supervised);
}
} // namespace

void run_windows_elevation_tests()
{
    SECTION("Windows desktop elevation policy");
    CHECK(needsElevation({}));
    CHECK(needsElevation({"--autostart"}));
    CHECK(needsElevation({"--dev", "--config", "C:\\配置 文件\\settings.json", "--autostart"}));
    CHECK(!needsElevation({}, true));
    CHECK(!needsElevation({"--autostart"}, true));
    CHECK(!needsElevation({}, false, true));
    CHECK(!needsElevation({"--autostart"}, false, true));
    // Protocol helpers must retain stdio, handles and their caller's token.
    for (const auto* flag : {"--stream-worker",
                             "--worker-service",
                             "--native-probe",
                             "--worker-service-install",
                             "--worker-service-remove",
                             "--quit-server",
                             "--has-user-rights",
                             "--setup-account",
                             "--vdisplay-guard",
                             "--vhid-apply",
                             "--vdisplay-apply",
                             "--status",
                             "--new-pin",
                             "--enable-internet",
                             "--set-admin-password",
                             "--clear-admin-password",
                             "--open-link",
                             "--print-link",
                             "--wait-link",
                             "--update-apply",
                             "--open-on-desktop",
                             "--owner-record",
                             "--remove-host-data",
                             "--native-bench",
                             "--local-request",
                             "--max-allowed-frame-rate",
                             "--max-allowed-bitrate",
                             "--max-allowed-stream-resolution",
                             "--allow-viewer-microphone",
                             "--help",
                             "--help-all",
                             "-h",
                             "-?",
                             "--version",
                             "-v"})
        CHECK(!needsElevation({"--dev", flag}));
    CHECK(!needsElevation({"--local-request={}"}));
    CHECK(!needsElevation({"--max-allowed-frame-rate=240"}));
    CHECK(!needsElevation({"--native-bench=encode"}));
    CHECK(needsElevation({"--status-other"}));
    CHECK(needsElevation({"--autostart-extra"}));
}
