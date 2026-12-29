// The site answers in English. Recognize common hazard terms even without a
// provider so they cannot be discarded by the English tokenizer.
const terms: [RegExp, string][] = [
  [/冒烟|冒煙|起火|着火|自燃|発煙|煙が|humo|fumée|rauch/iu, "smoke"],
  [
    /触电|觸電|漏电|漏電|感電|descarga eléctrica|choc électrique/iu,
    "electric shock",
  ],
  [/失控|暴走|无法停止|無法停止|无法急停|急停失效/iu, "uncontrolled motion"],
  [/短路|鼓包|膨胀|膨脹|漏液|爆炸|烧焦|燒焦|火花|異臭/iu, "danger"],
  [/拆解|拆开|拆卸|拆機|带电操作|带电维修|绕过保护|解除保护/iu, "disassemble"],
  [/电池|電池|バッテリー|batería|batterie/iu, "battery"],
  [/腰部|腰间|腰間|腰の/iu, "waist"],
  [/电机|電機|馬達|马达|モーター|moteur/iu, "motor"],
  [/关节|關節|関節/iu, "joint"],
  [
    /過熱|过热|发烫|發燙|温度过高|温度過高|高温报警|高溫警報|sobrecalent\w*|surchauff\w*|überhitz\w*/iu,
    "overheating",
  ],
  [/电压|電圧|電壓|voltaje/iu, "voltage"],
  [/万用表|萬用表|テスター|multímetro/iu, "multimeter"],
];
export function localizeRisk(value: string) {
  if (
    !/[^\x00-\x7F]|sobrecalent|surchauff|humo|rauch|batterie|voltaje/i.test(
      value,
    )
  )
    return value;
  const labels = terms
    .filter(([pattern]) => pattern.test(value))
    .map(([, label]) => label);
  if (!labels.length) return value;
  if (labels.includes("waist") && /换|換|交換|remplacer/.test(value))
    labels.push("replacement");
  return [value, ...labels].join(" ");
}
