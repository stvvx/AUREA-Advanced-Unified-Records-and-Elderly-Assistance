const BAD_WORDS = [
  'motherfucker', 'bullshit', 'asshole', 'putang ina', 'bastard', 'bitch', 'dammit',
  'fucker', 'fuck', 'cunt', 'shit', 'slut', 'whore', 'dick', 'piss', 'crap', 'damn',
  'gago', 'gaga', 'bobo', 'tanga', 'ulol', 'puta', 'tite', 'puke', 'leche', 'bwisit', 'ass',
];

const badWordPattern = new RegExp(
  `(^|[^\\p{L}\\p{N}_])(${BAD_WORDS
    .map((word) => word.split(' ').map((part) => part.split('').join('[\\W_]*')).join('[\\W_]*'))
    .sort((left, right) => right.length - left.length)
    .join('|')})(?=$|[^\\p{L}\\p{N}_])`,
  'giu',
);

/** Mask profanity in user submitted text while keeping punctuation and spacing intact. */
export function maskBadWords(value: string): string {
  return value.replace(badWordPattern, (match, prefix: string, word: string) =>
    `${prefix}${'*'.repeat(word.length)}`,
  );
}
