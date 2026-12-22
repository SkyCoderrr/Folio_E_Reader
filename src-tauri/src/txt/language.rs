/// The language of a text by its script. Latin script counts as English, because nothing here
/// tells its languages apart; other scripts that are not recognised are "und".
pub fn language(text: &str) -> &'static str {
    let (mut han, mut kana, mut hangul, mut latin, mut other) = (0usize, 0, 0, 0, 0);
    let (mut hans, mut hant) = (0, 0);
    let mut russian = 0;
    for c in text.chars() {
        match c {
            'a'..='z' | 'A'..='Z' | '\u{c0}'..='\u{24f}' => latin += 1,
            '\0'..='\u{bf}' => {}
            '这' | '为' | '国' | '书' | '来' | '时' | '说' | '个' | '们' | '会' | '发' | '东'
            | '车' | '长' | '门' | '万' | '与' | '云' | '后' | '里' | '无' | '见' | '风' | '龙'
            | '头' | '学' | '体' | '爱' => {
                hans += 1;
                han += 1;
            }
            '這' | '為' | '國' | '書' | '來' | '時' | '說' | '個' | '們' | '會' | '發' | '東'
            | '車' | '長' | '門' | '萬' | '與' | '雲' | '後' | '裡' | '無' | '見' | '風' | '龍'
            | '頭' | '學' | '體' | '愛' => {
                hant += 1;
                han += 1;
            }
            '\u{3400}'..='\u{9fff}' | '\u{f900}'..='\u{faff}' | '\u{20000}'..='\u{323af}' => {
                han += 1;
            }
            '\u{3041}'..='\u{3096}' | '\u{30a1}'..='\u{30fa}' | '\u{ff66}'..='\u{ff9f}' => {
                kana += 1
            }
            '\u{ac00}'..='\u{d7a3}' => hangul += 1,
            'ы' | 'э' | 'ё' | 'Ы' | 'Э' | 'Ё' => {
                russian += 1;
                other += 1;
            }
            c if c.is_alphabetic() => other += 1,
            _ => {}
        }
    }
    let east = han + kana + hangul;
    // A few Chinese names do not make an English novel Chinese.
    if east * 5 <= latin + other {
        return if latin >= other {
            "en"
        } else if russian * 200 > other {
            "ru"
        } else {
            "und"
        };
    }
    if kana * 10 > east {
        "ja"
    } else if hangul > han {
        "ko"
    } else if hant > hans {
        "zh-Hant"
    } else {
        "zh-Hans"
    }
}
