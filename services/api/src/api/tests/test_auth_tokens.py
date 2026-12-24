import time
from typing import Any

import jwt
import pytest
from api.auth.dependencies import JWKSClient, verify_token
from api.settings import settings
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from jwt.algorithms import RSAAlgorithm
from pytest_mock import MockerFixture

WEB_APP = "web-app-client-id"


@pytest.fixture
def signing_key(mocker: MockerFixture) -> rsa.RSAPrivateKey:
  key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
  jwks = {"keys": [{**RSAAlgorithm.to_jwk(key.public_key(), as_dict=True), "alg": "RS256", "kid": "test-kid"}]}
  mocker.patch.object(JWKSClient, "get_jwks", mocker.AsyncMock(return_value=jwks))
  mocker.patch.object(settings, "AUTH0_DOMAIN", "bessel-test.example.com")
  mocker.patch.object(settings, "AUTH0_AUDIENCE", "https://api.bessel.test")
  return key


async def _verify(key: rsa.RSAPrivateKey, **overrides: Any) -> str:
  now = int(time.time())
  claims = {
    "iss": f"https://{settings.AUTH0_DOMAIN}/",
    "sub": "auth0|someone",
    "aud": settings.AUTH0_AUDIENCE,
    "azp": WEB_APP,
    "iat": now,
    "exp": now + 3600,
  } | overrides
  pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
  token = jwt.encode(claims, pem, algorithm="RS256", headers={"kid": "test-kid"})
  return (await verify_token(HTTPAuthorizationCredentials(scheme="Bearer", credentials=token))).sub


class TestWebApiTokens:
  @pytest.mark.asyncio
  async def test_only_our_own_apps_tokens_are_accepted(self, signing_key: rsa.RSAPrivateKey, mocker: MockerFixture) -> None:
    # Anyone can register an app in the tenant (for MCP); its token for the web API's audience must not pass.
    mocker.patch.object(settings, "AUTH0_CLIENT_IDS", [WEB_APP, "ios-app-client-id"])

    assert await _verify(signing_key) == "auth0|someone"
    assert await _verify(signing_key, azp="ios-app-client-id") == "auth0|someone"
    for other in ({"azp": "registered-by-an-attacker"}, {"azp": None}):
      with pytest.raises(HTTPException) as refused:
        await _verify(signing_key, **other)
      assert refused.value.status_code == 401

  @pytest.mark.asyncio
  async def test_without_a_list_any_app_is_accepted(self, signing_key: rsa.RSAPrivateKey, mocker: MockerFixture) -> None:
    mocker.patch.object(settings, "AUTH0_CLIENT_IDS", [])
    assert await _verify(signing_key, azp="anything") == "auth0|someone"

  @pytest.mark.asyncio
  async def test_clocks_may_differ_a_little_but_an_expired_token_is_refused(self, signing_key: rsa.RSAPrivateKey, mocker: MockerFixture) -> None:
    mocker.patch.object(settings, "AUTH0_CLIENT_IDS", [])
    now = int(time.time())
    assert await _verify(signing_key, iat=now + 5) == "auth0|someone"
    with pytest.raises(HTTPException):
      await _verify(signing_key, exp=now - 1)

  @pytest.mark.asyncio
  @pytest.mark.parametrize("algorithm", ["HS256", "none"])
  async def test_only_auth0s_own_signature_counts(self, signing_key: rsa.RSAPrivateKey, mocker: MockerFixture, algorithm: str) -> None:
    mocker.patch.object(settings, "AUTH0_CLIENT_IDS", [])
    claims = {"iss": f"https://{settings.AUTH0_DOMAIN}/", "sub": "auth0|x", "aud": settings.AUTH0_AUDIENCE, "exp": int(time.time()) + 60}
    token = jwt.encode(claims, "x" * 32 if algorithm == "HS256" else None, algorithm=algorithm, headers={"kid": "test-kid"})
    with pytest.raises(HTTPException) as refused:
      await verify_token(HTTPAuthorizationCredentials(scheme="Bearer", credentials=token))
    assert refused.value.status_code == 401
