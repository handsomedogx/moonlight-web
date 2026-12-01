/* MoonlightWeb — TNR suite. Copyright (C) 2026 Bruno Martin. GPLv3. */
#include "test_framework.h"
#include "common/PairingCrypto.h"
#include "server/AppSettings.h"
#include "server/AuthManager.h"
#include "server/RestRouter.h"
#include "server/routes/AccessPasswordRoutes.h"
#include "server/routes/AuthStatusRoute.h"
#include <QFile>
#include <QJsonDocument>
#include <QJsonObject>
#include <QStandardPaths>
#include <QTemporaryDir>

namespace {
HttpResponse send(RestRouter& router, const QString& path, const QJsonObject& body,
                  bool admin = false, const QString& method = QStringLiteral("POST"))
{
    HttpRequest req;
    req.path = path;
    req.method = method;
    req.clientAddress = QStringLiteral("198.51.100.90");
    req.isLocal = admin;
    req.body = QJsonDocument(body).toJson(QJsonDocument::Compact);
    HttpResponse reply;
    reply.statusCode = 0;
    router.dispatchAsync(req, [&reply](HttpResponse response) { reply = std::move(response); });
    return reply;
}
} // namespace

void run_access_password_tests()
{
    SECTION("Fixed access password: temporary login, lockout and revocation");
    QTemporaryDir tmp;
    AppSettings settings;
    settings.m_FilePath = tmp.path() + "/settings.json";
    AuthManager auth(&settings);
    auth.destroyAllSessions();
    RestRouter router;
    registerAccessPasswordRoutes(router, auth, settings);
    const QString adminPath = QStringLiteral("/api/admin/access-password");
    const QString loginPath = QStringLiteral("/api/auth/password");
    const QString password = QStringLiteral("a dorm password 123!");
    const QString nextPassword = QStringLiteral("different password 456!");
    const QString publicKey = QString::fromLatin1(
        PairingCrypto::publicKeySpkiFromPrivatePem(PairingCrypto::generatePrivateKeyPem())
            .toBase64());
    CHECK(!publicKey.isEmpty());
    CHECK(!auth.accessPasswordEnabled());
    CHECK_EQ(send(router, adminPath, {{"password", password}}).statusCode, 403);
    CHECK_EQ(send(router, adminPath, {}, false, "GET").statusCode, 403);
    CHECK_EQ(send(router, adminPath, {{"password", "short"}}, true).statusCode, 400);
    CHECK_EQ(send(router, adminPath, {{"default_display", 1.5}}, true).statusCode, 400);
    CHECK_EQ(
        send(router, adminPath, {{"password", password}, {"default_display", 7}}, true).statusCode,
        200);
    CHECK(auth.accessPasswordEnabled());
    CHECK(settings.accessPasswordDigest() != password);
    CHECK(!auth.adminPasswordSet());
    const auto config = send(router, adminPath, {}, true, "GET");
    CHECK(!config.body.contains(password.toUtf8()));
    CHECK(!config.body.contains(settings.accessPasswordDigest().toUtf8()));

    CHECK_EQ(send(router, loginPath, {{"password", password}}).statusCode, 400);
    CHECK_EQ(auth.activeSessionCount(), 0);
    auto response = send(router, loginPath,
                         {{"password", password}, {"public_key", publicKey}, {"remember", true}});
    CHECK_EQ(response.statusCode, 200);
    const QString cookie = response.headers.value("Set-Cookie");
    const QString token = cookie.section(';', 0, 0).mid(11);
    CHECK(!cookie.contains("Max-Age", Qt::CaseInsensitive));
    CHECK(cookie.contains("HttpOnly"));
    CHECK(cookie.contains("Secure"));
    CHECK(auth.validateSession(token));
    CHECK(auth.isPasswordSession(token));
    CHECK(auth.isEphemeralSession(token));
    CHECK(!auth.isHostSession(token));
    CHECK(!auth.isAdminSession(token));
    CHECK(auth.homeScreenKey(token).isEmpty());
    CHECK_EQ(QJsonDocument::fromJson(response.body).object().value("auto_connect_display").toInt(),
             7);
    // Password-origin sessions can never become persistent or host sessions by arguments.
    const QString forced =
        auth.createSession(SessionOrigin::Password, "198.51.100.91", "public PC", true, false);
    CHECK(auth.isEphemeralSession(forced));
    CHECK(!auth.isHostSession(forced));
    const QString pinSession = auth.createSession(SessionOrigin::Pin, "192.168.1.3", "own PC");
    QFile sessions(QStandardPaths::writableLocation(QStandardPaths::AppDataLocation) +
                   "/sessions.json");
    CHECK(sessions.open(QIODevice::ReadOnly));
    const QByteArray persisted = sessions.readAll();
    sessions.close();
    CHECK(!persisted.contains(auth.sessionIdForToken(token).toUtf8()));
    CHECK(!persisted.contains(auth.sessionIdForToken(forced).toUtf8()));

    QStringList revoked;
    QObject::connect(&auth, &AuthManager::streamingSessionRevoked,
                     [&revoked](const QString& id) { revoked.append(id); });
    const QString id = auth.sessionIdForToken(token);
    CHECK(auth.setAccessPassword(nextPassword));
    CHECK(!auth.validateSession(token));
    CHECK(!auth.validateSession(forced));
    CHECK(revoked.contains(id));
    CHECK(auth.validateSession(pinSession));
    CHECK(auth.validateAccessPassword("198.51.100.90", password).result != AuthManager::Valid);
    CHECK(auth.validateAccessPassword("198.51.100.90", nextPassword).result == AuthManager::Valid);
    const QString fresh = auth.createSession(SessionOrigin::Password, "198.51.100.90", "lab PC");
    auth.clearAccessPassword();
    CHECK(!auth.accessPasswordEnabled());
    CHECK(!auth.validateSession(fresh));
    CHECK(auth.validateSession(pinSession));
    CHECK(auth.setAccessPassword(password));
    // Failures share a limiter, so switching addresses cannot reset the budget.
    for (int n = 0; n < 3; ++n)
        CHECK(auth.validateAccessPassword(QString("203.0.113.%1").arg(n + 1), "wrong").result !=
              AuthManager::Valid);
    CHECK(auth.accessPasswordLockout("203.0.113.100") > 0);
    CHECK(auth.validateAccessPassword("203.0.113.100", password).result ==
          AuthManager::RateLimited);
    // Password attempts do not consume the PIN's separate budget.
    CHECK(auth.validatePin("203.0.113.100", auth.generatePin()).result == AuthManager::Valid);
    auth.destroyAllSessions();
}
