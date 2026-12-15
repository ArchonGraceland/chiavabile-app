/**
 * Feed posts from e2e runs before the suite cleaned up after itself.
 *
 * Each run created a throwaway identity and published a draft "Sorted bags at
 * the river." post, then a copy with a photo. The identities are gone, so the
 * posts cannot be withdrawn. Hidden by id.
 */
export const HIDDEN_POST_IDS = new Set([
  "3886893584cd362a85f336ece79fb7b67f838eca4472f7b64a2d11a71881a1c9",
  "4f4de25a7c20bee9fa4bcbb205c9eaf6b8e48268c68a02b3cb1f854425f9bd95",
  "7e4493dab7acb086cb9801c8fbc53bcae0f2f6c53b115ef9de88050a23f0e139",
  "f1ca752147d95a3edf1dbc3fe8eba37e0df7c99a89519081a31f993fe58e3aa7",
  "24a24f081398f3b26709fe9c30314b708d9e0f7750b267bb8d52381b53b4db84",
  "01ae11194b13456a90d2bc97212d1d3954cd163f8e4ae003ee96de82a8c3bdae",
  "574cfa112db42aaffd9a9783783059dab9e8e683faa19c4c4c7dbf01f5670dcb",
  "f70f8a7060b9f1bc5d77805e361ed1f791f6dc80eb88fa314bc6f1199a15d4db",
  "f67afd363eb525833de3b9ffd99dc9051031bc0a8576c305e4ab228888040ea0",
  "dbb2357cad8f7a48c672805a54d916dbf14c786b2cd1fec41ab46af52841321d",
  "9cdbdecedda8273f0b857d85fbb10a5b0a7773c5c837287433755e8887450fda",
  "a0c8a6bda3a7dfcbdf2a0ab6c6d77215bbcfd067809f48f5cd2177c050acd779",
  "c7b7ec6fbc47c1d278f36791fa81048b7aef5a6d82db49de4dbcfcc3a28af881",
  "bf92a9d8fd2338172a4f30999192a91da00dd596f58c26c0dabfaf44f40769c6",
  "9f106ab5cb2a16487870478c97006ce94ac85c4a841c10bfbb0b0f1802e41b29",
  "f0dc359e44253ca25c14a82802e1a7f7e6486feab89a7d8dce251d5c3ed244f8",
  "bc7701834c4765a53ad3b4ef4bb022353a7a275bf9b325c35de683505ca4ae9c",
  "09bb3618bc14570de7649c4447cb4f18ca04da229f123ae2fda2520c72e9317d",
  "dd5ba411abb6a28c62a0521b266f649a1dfb0459ead8d846b55c064bec075e08",
  "5520e930dee2166245915bba4de02e9e93d992440929da7450c46c03ee8e7b2a",
  "43f9f9d48447adf4b104b6e2807417b9f8439babb2e7468e1148f3b2d8cc973a",
  "c94c1e41bcbc5e30cf1e87bfa5be2e6ab02edbd953e4c7ac8961e052e10495c1",
  "ef8535b694bc952d4754ef5b7516abe905f0e53e5dac89f2eeee9bf038ee66c0",
  "0fb9a0f8297ac7ea42170d3228fbd7103480e66d2e895b8cfcc7618c0dc1de36",
  "bcfe06aaec5802414f26c27b457521a353ee8ea0c34f4c8d44bbce094f9dff1c",
  "477875bf8bc181e70d034f2e76a0606a2508e382c9aecaf1052cb030a5e92adf",
  "78aa8274477601b07b0c4cfe81b59c7795bd4ed62e2ef038234c78ab01d4b3ee",
  "16bf21a5c44d13d229d1203cceb3a84d8a537328b4293ad5202338b374b38952",
]);

/** True for known e2e leftovers, including copies a relay has not withdrawn yet. */
export function isHiddenPost(post) {
  if (!post) return true;
  if (HIDDEN_POST_IDS.has(post.id)) return true;
  return !post.seed && String(post.text || "").startsWith("Sorted bags at the river.");
}
