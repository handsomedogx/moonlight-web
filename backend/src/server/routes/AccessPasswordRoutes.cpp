/* MoonlightWeb — Copyright (C) 2026 Bruno Martin. GPLv3. */
#include "AccessPasswordRoutes.h"

#include "server/AppSettings.h"
#include "server/AuthManager.h"
#include "server/RestRouter.h"
#include "server/SessionCookie.h"
#include "common/PairingCrypto.h"

#include <QJsonDocument>
#include <QJsonObject>

void registerAccessPasswordRoutes(RestRouter& router, AuthManager& auth, AppSettings& settings)
{
    router.post("/api/auth/password", [&auth, &settings](const HttpRequest& req) {
        if (req.adminLocked) return HttpResponse::error(403, "Access disabled");
        const QJsonObject body = QJsonDocument::fromJson(req.body).object();
        const QString password = body.value("password").toString();
        if (password.isEmpty() || password.size() > 256)
            return HttpResponse::error(400, "Invalid password length");
        const auto result = auth.validateAccessPassword(
            AuthManager::attemptAddress(req.clientAddress, req.headers), password);
        if (result.result != AuthManager::Valid) {
            return HttpResponse::json(
                QJsonObject{{"error", result.result == AuthManager::RateLimited
                                          ? "rate_limited"
                                          : "invalid_password"},
                            {"remaining", result.remainingAttempts},
                            {"lockout_seconds", result.lockoutSeconds}},
                result.result == AuthManager::RateLimited ? 429 : 401);
        }

        // A password grants streaming only. Never create a host/admin session,
        // never persist it, and require the browser key before issuing a cookie.
        const QByteArray key = QByteArray::fromBase64(body.value("public_key").toString().toUtf8());
        const QString token =
            auth.createSession(SessionOrigin::Password, req.clientAddress,
                               body.value("machine_name").toString().left(24), false, true);
        if (key.isEmpty() || !auth.bindSessionKey(token, key)) {
            auth.logoutSession(token);
            return HttpResponse::error(400, "A valid browser key is required");
        }
        const QByteArray hostKey = settings.hostSigningPublicKey();
        HttpResponse response = HttpResponse::json(
            QJsonObject{{"status", "ok"},
                        {"remembered", false},
                        {"pairing_key", "bound"},
                        {"host_public_key", QString::fromLatin1(hostKey.toBase64())},
                        {"host_id", PairingCrypto::keyId(hostKey)},
                        {"auto_connect_display", settings.accessDefaultDisplay()}});
        response.headers["Set-Cookie"] = sessionCookie(token, false, 0);
        return response;
    });

    router.get("/api/admin/access-password", [&auth, &settings](const HttpRequest& req) {
        if (!req.isLocal || req.adminLocked)
            return HttpResponse::error(403, "Administrator access required");
        return HttpResponse::json(
            QJsonObject{{"access_password_enabled", auth.accessPasswordEnabled()},
                        {"access_default_display", settings.accessDefaultDisplay()}});
    });

    router.post("/api/admin/access-password", [&auth, &settings](const HttpRequest& req) {
        if (!req.isLocal || req.adminLocked)
            return HttpResponse::error(403, "Administrator access required");
        const QJsonObject body = QJsonDocument::fromJson(req.body).object();
        const QString password = body.value("password").toString();
        if (!password.isEmpty() &&
            (password.size() < AuthManager::MIN_ACCESS_PASSWORD_LEN || password.size() > 256))
            return HttpResponse::error(400, "Password must contain 12 to 256 characters");
        if (body.contains("default_display") &&
            (!body.value("default_display").isDouble() ||
             body.value("default_display").toInt(-1) < 0 ||
             body.value("default_display").toDouble() != body.value("default_display").toInt(-1)))
            return HttpResponse::error(400, "Invalid display");
        if (body.value("clear").toBool() && !password.isEmpty())
            return HttpResponse::error(400, "Conflicting password action");
        if (!password.isEmpty())
            auth.setAccessPassword(password);
        else if (body.value("clear").toBool())
            auth.clearAccessPassword();
        if (body.contains("default_display"))
            settings.setAccessDefaultDisplay(body.value("default_display").toInt());
        return HttpResponse::json(
            QJsonObject{{"status", "ok"},
                        {"access_password_enabled", auth.accessPasswordEnabled()},
                        {"access_default_display", settings.accessDefaultDisplay()}});
    });
}
