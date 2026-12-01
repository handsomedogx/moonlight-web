/* MoonlightWeb — Copyright (C) 2026 Bruno Martin. GPLv3. */
#include "common/WindowsElevation.h"
#include "common/Edition.h"

#include <QtGlobal>
#include <cstring>
#include <initializer_list>

#ifdef Q_OS_WIN
#include "common/OwnedChild.h"
#include <QDir>
#include <windows.h>
#include <shellapi.h>
#endif

namespace mw::elevation {

bool required(int argc, char** argv, bool elevated, bool supervised)
{
    if (elevated || supervised || mw::edition::stdoutIsPayload(argc, argv)) return false;
    for (int i = 1; i < argc; ++i) {
        if (mw::edition::isTransientCommand(argv[i])) return false;
        for (const char* flag : {"--quit-server", "--has-user-rights", "--setup-account",
                                 "--vdisplay-guard", "--vhid-apply", "--vdisplay-apply"}) {
            const auto n = std::strlen(flag);
            if (argv[i] && std::strncmp(argv[i], flag, n) == 0 &&
                (argv[i][n] == '\0' || argv[i][n] == '='))
                return false;
        }
    }
    return true;
}

int relaunch()
{
#ifdef Q_OS_WIN
    wchar_t executable[32768];
    const DWORD size = GetModuleFileNameW(nullptr, executable, 32768);
    if (!size || size >= 32768) return ERROR_BAD_PATHNAME;
    int count = 0;
    wchar_t** words = CommandLineToArgvW(GetCommandLineW(), &count);
    if (!words) return static_cast<int>(GetLastError());
    QStringList arguments;
    for (int i = 1; i < count; ++i)
        arguments << QString::fromWCharArray(words[i]);
    LocalFree(words);
    const auto parameters = mw::OwnedChild::commandLine({}, arguments).toStdWString();
    const auto directory = QDir::toNativeSeparators(QDir::currentPath()).toStdWString();
    SHELLEXECUTEINFOW info{};
    info.cbSize = sizeof(info);
    info.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC;
    info.lpVerb = L"runas";
    info.lpFile = executable;
    info.lpParameters = parameters.c_str();
    info.lpDirectory = directory.c_str();
    info.nShow = SW_SHOWNORMAL;
    if (!ShellExecuteExW(&info)) {
        const DWORD error = GetLastError();
        if (error != ERROR_CANCELLED) {
            const auto message = QStringLiteral("Administrator startup failed (Windows error %1).")
                                     .arg(error)
                                     .toStdWString();
            MessageBoxW(nullptr, message.c_str(), L"MoonlightWeb", MB_OK | MB_ICONERROR);
        }
        return static_cast<int>(error);
    }
    if (info.hProcess) CloseHandle(info.hProcess);
    return 0;
#else
    return 1;
#endif
}

} // namespace mw::elevation
