const PRF_SALT = "sealed.msk.prf.salt.v1";
const BACKUP_ELIGIBLE_FLAG = 0x08;

type PrfOutput = { prf?: { results?: { first?: ArrayBuffer } } };

function randomBytes() {
  return crypto.getRandomValues(new Uint8Array(32));
}

function prfExtension() {
  return { prf: { eval: { first: new Uint8Array(new TextEncoder().encode(PRF_SALT)) } } } as AuthenticationExtensionsClientInputs;
}

function requireSyncable(authenticatorData: ArrayBuffer) {
  if ((new Uint8Array(authenticatorData)[32] & BACKUP_ELIGIBLE_FLAG) === 0) {
    throw new Error("This passkey cannot sync to other devices. Use a synced password manager.");
  }
}

async function readSecret(allowed?: ArrayBuffer): Promise<Uint8Array> {
  const credential = (await navigator.credentials.get({
    publicKey: {
      challenge: randomBytes(),
      userVerification: "required",
      allowCredentials: allowed ? [{ type: "public-key", id: allowed }] : [],
      extensions: prfExtension(),
    },
  })) as PublicKeyCredential | null;
  if (!credential) throw new Error("No passkey was selected.");
  requireSyncable((credential.response as AuthenticatorAssertionResponse).authenticatorData);
  const first = (credential.getClientExtensionResults() as PrfOutput).prf?.results?.first;
  if (!first) throw new Error("This passkey or browser does not support PRF.");
  return new Uint8Array(first);
}

export function signInWithPasskey() {
  return readSecret();
}

export async function createPasskey(): Promise<Uint8Array> {
  const credential = (await navigator.credentials.create({
    publicKey: {
      rp: { name: "SEALED" },
      user: { id: randomBytes(), name: "SEALED test account", displayName: "SEALED test account" },
      challenge: randomBytes(),
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
      extensions: prfExtension(),
    },
  })) as PublicKeyCredential | null;
  if (!credential) throw new Error("The passkey was not created.");
  requireSyncable((credential.response as AuthenticatorAttestationResponse).getAuthenticatorData());
  const first = (credential.getClientExtensionResults() as PrfOutput).prf?.results?.first;
  // Some browsers only return the PRF value on a later sign-in.
  return first ? new Uint8Array(first) : readSecret(credential.rawId);
}
