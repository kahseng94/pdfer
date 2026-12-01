"""Local handling for keys, tokens, passwords and redaction."""

from pdfer.developer.model import Tool, area, choice, field_spec as field

GROUP = "Security"
ALGORITHMS = ["Ed25519", "RSA", "ECDSA P-256", "ECDSA P-384"]
RSA_BITS = ["2048", "3072", "4096"]
YES_NO = ["Yes", "No"]
TOOLS = [
    Tool("key-pair-generator", "Key Pair Generator", None, [
        choice("algorithm", "Algorithm", ALGORITHMS), choice("bits", "RSA key size", RSA_BITS),
        choice("format", "Export format", ["PEM", "JWK", "OpenSSH"]),
    ], "Generate key pair"),
    Tool("rsa-key-generator", "RSA Key Generator", None, [choice("bits", "RSA key size", RSA_BITS)], "Generate RSA pair"),
    Tool("text-redactor", "Text Redactor", None, [
        area("Text to redact"), choice("emails", "Mask email addresses", YES_NO), choice("phones", "Mask phone numbers", YES_NO),
        choice("cards", "Mask payment card numbers", YES_NO), area("Names to mask (one per line)", key="names"),
        choice("style", "Replacement", ["Solid block", "Category label"]),
    ], "Redact text"),
    Tool("password-generator", "Password Generator", None, [
        field("length", "Password length", "number", 20),
        choice("lowercase", "Include lowercase", YES_NO), choice("uppercase", "Include uppercase", YES_NO),
        choice("digits", "Include digits", YES_NO), choice("symbols", "Include symbols", YES_NO),
        choice("ambiguous", "Omit similar characters (O, 0, I, l and 1)", ["No", "Yes"]),
        field("custom", "Use a custom alphabet (optional)"), field("quantity", "Number of passwords", "number", 1),
    ], "Generate passwords"),
    Tool("jwt-inspect", "Token Inspector", None, [
        area("JWT"), choice("verify", "Signature verification", ["Inspect claims only", "HS256", "HS384", "HS512"]),
        field("secret", "HMAC secret (for verification)", "password"),
    ], "Inspect token"),
]
