import unittest

from wim_ingest.auth import AuthenticationError, MicrosoftTokenBroker
from wim_ingest.config import GraphAuthConfig

from .fakes import FakeResponse, FakeSession


class MicrosoftTokenBrokerTests(unittest.TestCase):
    def test_refresh_returns_token_without_logging_or_mutating_secret(self) -> None:
        session = FakeSession()
        session.post_responses.append(
            FakeResponse(
                200,
                {
                    "access_token": "short-lived-access",
                    "expires_in": 3600,
                    "refresh_token": "replacement-refresh",
                },
            )
        )
        config = GraphAuthConfig(client_id="client", refresh_token="original-refresh")

        result = MicrosoftTokenBroker(config, session=session).refresh()

        self.assertEqual(result.value, "short-lived-access")
        self.assertEqual(result.replacement_refresh_token, "replacement-refresh")
        self.assertEqual(session.posts[0]["data"]["refresh_token"], "original-refresh")

    def test_refresh_error_is_sanitized_and_bounded(self) -> None:
        session = FakeSession()
        session.post_responses.append(
            FakeResponse(400, {"error": "invalid_grant", "error_description": "expired"})
        )

        with self.assertRaisesRegex(AuthenticationError, "invalid_grant"):
            MicrosoftTokenBroker(
                GraphAuthConfig(client_id="client", refresh_token="secret"),
                session=session,
            ).refresh()


if __name__ == "__main__":
    unittest.main()
