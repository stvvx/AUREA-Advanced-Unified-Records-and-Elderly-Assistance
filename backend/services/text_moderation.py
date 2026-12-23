"""Small shared profanity mask for user submitted community and feedback text."""

import re


_BAD_WORDS = (
    "ass", "asshole", "bastard", "bitch", "bullshit", "crap", "cunt",
    "damn", "dammit", "dick", "fucker", "fuck", "motherfucker", "piss",
    "shit", "slut", "whore", "gago", "gaga", "bobo", "tanga", "ulol",
    "puta", "putang ina", "tite", "puke", "leche", "bwisit", "tanginamo", "putangina", 
    "tangina", "nigga", "nigger", "baliw"
)


def _word_pattern(word):
    # Permit punctuation or spaces between letters so common obfuscations match.
    letters = [re.escape(char) for char in word if char.isalnum()]
    return r"[\W_]*".join(letters)


_BAD_WORD_PATTERN = re.compile(
    r"(?<!\w)(?:" + "|".join(sorted((_word_pattern(word) for word in _BAD_WORDS), key=len, reverse=True)) + r")(?!\w)",
    re.IGNORECASE | re.UNICODE,
)


def mask_bad_words(value):
    """Replace each matched word with same-length asterisks."""
    if not isinstance(value, str) or not value:
        return value
    return _BAD_WORD_PATTERN.sub(lambda match: "*" * len(match.group(0)), value)
