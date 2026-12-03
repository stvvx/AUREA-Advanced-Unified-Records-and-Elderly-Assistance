type CompletionProfile = {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  dob?: string | null;
  gender?: string | null;
  contact?: string | null;
  address?: string | null;
  category?: string | null;
  sourceOfIncome?: string | null;
  occupation?: string | null;
};

export function getProfileCompletion(profile: CompletionProfile) {
  const requiredFields: { value?: string | null; label: string; hint: string }[] = [
    { value: profile.firstName, label: 'first name', hint: 'Add your first name' },
    { value: profile.lastName, label: 'last name', hint: 'Add your last name' },
    { value: profile.email, label: 'email address', hint: 'Add your email' },
    { value: profile.dob, label: 'date of birth', hint: 'Add your date of birth' },
    { value: profile.gender, label: 'gender', hint: 'Choose your gender' },
    { value: profile.category && !['not specified', 'none', 'null', 'n/a'].includes(profile.category.trim().toLowerCase()) ? profile.category : '', label: 'senior category', hint: 'Set your health or mobility category' },
    { value: profile.contact, label: 'contact number', hint: 'Add a contact number' },
    { value: profile.address, label: 'home address', hint: 'Add your home address' },
  ];

  if (profile.sourceOfIncome === 'Working') {
    requiredFields.push({ value: profile.occupation, label: 'type of work', hint: 'Add your type of work' });
  }

  const isProvided = (value?: string | null) => {
    const normalized = String(value ?? '').trim().toLowerCase();
    return !!normalized && !['not specified', 'none', 'null', 'n/a', 'na', 'pateros'].includes(normalized);
  };

  return requiredFields.map(({ value, label, hint }) => ({ done: isProvided(value), label, hint }));
}
