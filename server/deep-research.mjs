// HP Bazooka, the first personal Research pilot.
const PILOT_ISINS = new Set([
  'US02079K3059', 'US30303M1027', 'US0231351067', 'US67066G1040',
  'US5949181045', 'US81762P1021', 'US0378331005', 'US0079031078',
  'US0404132054', 'US6974351057', 'US22788C1053', 'US18915M1071'
]);

export function validResearchIsin(value) {
  if (typeof value !== 'string' || !/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(value)) return false;
  const digits = [...value].map(character => parseInt(character, 36)).join('');
  const sum = [...digits].reverse().reduce((total, digit, index) => {
    const weighted = Number(digit) * (index % 2 + 1);
    return total + Math.floor(weighted / 10) + weighted % 10;
  }, 0);
  return sum % 10 === 0;
}

export function isDeepResearchPilotIsin(value) { return PILOT_ISINS.has(value); }
