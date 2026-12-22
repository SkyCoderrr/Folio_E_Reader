use crate::txt::decode;
use std::{fs::File, io::Read, path::Path};

const PAIRS: [(char, char); 9] = [
    ('《', '》'),
    ('【', '】'),
    ('[', ']'),
    ('［', '］'),
    ('〔', '〕'),
    ('(', ')'),
    ('（', '）'),
    ('「', '」'),
    ('『', '』'),
];
fn opening(c: char) -> bool {
    PAIRS.iter().any(|(open, _)| *open == c)
}
fn closing(c: char) -> bool {
    PAIRS.iter().any(|(_, close)| *close == c)
}
/// The text inside a leading bracket pair, and what follows it.
fn leading(text: &str) -> Option<(char, &str, &str)> {
    let first = text.chars().next()?;
    let (_, close) = PAIRS.into_iter().find(|(open, _)| *open == first)?;
    let inner = &text[first.len_utf8()..];
    let end = inner.find(close)?;
    Some((first, &inner[..end], inner[end + close.len_utf8()..].trim()))
}
/// The text before a trailing bracket pair, and what is inside it.
fn trailing(text: &str) -> Option<(&str, &str)> {
    let last = text.chars().next_back()?;
    let (open, _) = PAIRS.into_iter().find(|(_, close)| *close == last)?;
    let start = text.rfind(open)?;
    let inner = &text[start + open.len_utf8()..text.len() - last.len_utf8()];
    Some((text[..start].trim(), inner))
}

fn author(text: &str) -> Option<String> {
    text.match_indices("作者")
        .find_map(|(index, _)| author_tail(&text[index + "作者".len()..]))
        .or_else(|| {
            // The header of an English text file, such as those of Project Gutenberg.
            text.lines()
                .find_map(|line| name(line.trim_start().strip_prefix("Author:")?))
        })
}
fn author_tail(tail: &str) -> Option<String> {
    name(tail.trim_start().strip_prefix([':', '：'])?)
}
/// A name at the start of `text`, up to the end of the line, a gap or the next piece of data.
fn name(text: &str) -> Option<String> {
    let line = text.lines().next().unwrap_or_default().trim();
    // "[美]" or "（英）" is the author's country.
    let line = leading(line)
        .filter(|(_, tag, rest)| tag.chars().count() <= 4 && !rest.is_empty())
        .map_or(line, |(_, _, rest)| rest);
    let end = line
        .find(|c| opening(c) || closing(c) || matches!(c, '，' | '；' | '。' | '|' | '｜' | '/'))
        .unwrap_or(line.len());
    let mut name = String::new();
    // Chinese names hold no spaces, so a space ends them. "J. K. Rowling" goes on.
    for word in line[..end].split([' ', '\u{3000}', '\t']) {
        let latin = |s: &str| !s.chars().any(|c| c >= '\u{2e80}');
        if !name.is_empty() {
            if word.is_empty() || !latin(&name) || !latin(word) || word.contains(':') {
                break;
            }
            name.push(' ');
        }
        name.push_str(word);
    }
    let name: String = name.chars().take(40).collect();
    let name = name.trim();
    let unknown = ["不详", "不詳", "佚名", "未知", "匿名", "无名氏", "Unknown"];
    (!name.is_empty() && !unknown.contains(&name)).then(|| name.to_owned())
}
/// "The Hobbit by J.R.R. Tolkien" names its author; "Stand by Me" does not.
fn by_author(stem: &str) -> Option<(&str, &str)> {
    let at = stem.to_ascii_lowercase().rfind(" by ")?;
    let (title, person) = (stem[..at].trim(), stem[at + 4..].trim());
    let words: Vec<&str> = person.split_whitespace().collect();
    let particles = [
        "de", "da", "di", "du", "la", "le", "van", "von", "der", "den", "del", "bin", "al", "and",
        "&",
    ];
    let named = words.iter().all(|w| {
        particles.contains(w)
            || w.chars()
                .next()
                .is_some_and(|c| c.is_uppercase() || c > '\u{2e80}')
    });
    let first = *words.first()?;
    let article = ["The", "A", "An", "My"].contains(&first);
    // One plain word is too little to go on, unless brackets mark where the title ends.
    let bracketed = trailing(title).is_some_and(|(before, _)| before.is_empty());
    let clear = bracketed
        || named && !article && (words.len() > 1 || first.contains('.') || !person.is_ascii());
    (!title.is_empty() && clear).then_some((title, person))
}
/// Labels that file sites add around a title: 【完结】, （精校版全本）.
fn label(tag: &str) -> bool {
    [
        "完结",
        "完本",
        "全本",
        "全集",
        "全文",
        "全书",
        "完整",
        "精校",
        "校对",
        "未删",
        "番外",
        "下载",
        "电子书",
        "TXT",
        "txt",
        "www",
        ".com",
        "作者",
        "完結",
        "連載",
        "连载",
    ]
    .iter()
    .any(|word| tag.contains(word))
}
/// What follows a title in 《》 without labels and the author. It can tell the books of a series
/// apart: "II绝世唐门", "第二部", "（上）".
fn addition(mut rest: &str, author: Option<&str>) -> String {
    let separator = |c: char| c.is_whitespace() || "-_—·.,，".contains(c);
    let person = |s: &str| author == Some(s.trim().trim_end_matches('著').trim_end());
    let mut out = String::new();
    loop {
        rest = rest.trim_start_matches(separator);
        if rest.is_empty() || person(rest) {
            return out;
        }
        let bracket = leading(rest);
        let (part, noise, next) = if let Some((_, tag, next)) = bracket {
            let whole = rest[..rest.len() - next.len()].trim_end();
            (whole, label(tag) || person(tag), next)
        } else {
            let first = rest.chars().next().map_or(0, char::len_utf8);
            let end = rest[first..]
                .find(|c| opening(c) || c.is_whitespace() || c == '_')
                .map_or(rest.len(), |i| first + i);
            let word = &rest[..end];
            // The extra chapters of a book can be a file of their own.
            let noise = label(word) && !word.starts_with("番外") || person(word);
            (word, noise, &rest[end..])
        };
        if !noise {
            if bracket.is_none() {
                out.push(' ');
            }
            out.push_str(part);
        }
        rest = next;
    }
}
fn clean(stem: &str, author: Option<&str>) -> String {
    // Cutting "三体（作者：刘慈欣）" at the author leaves an open bracket.
    let mut title = stem.trim_end_matches(|c: char| c.is_whitespace() || opening(c));
    if let Some(open) = title.find('《')
        && let Some((_, inner, rest)) = leading(&title[open..])
        && !inner.trim().is_empty()
        && !rest.contains('《')
        && !rest.starts_with(['的', '与', '和', '有', '读', '之'])
    {
        return format!("{}{}", inner.trim(), addition(rest, author));
    }
    title = title.trim();
    while let Some((open, inner, rest)) = leading(title) {
        if rest.is_empty() {
            // Brackets around the whole name.
            title = inner.trim();
            break;
        }
        // "《盗墓笔记》之七星鲁王宫" is one title. So can be round brackets.
        if open == '《' || matches!(open, '(' | '（') && !label(inner) {
            break;
        }
        title = rest;
    }
    while let Some((before, _)) = trailing(title).filter(|(b, tag)| !b.is_empty() && label(tag)) {
        title = before;
    }
    title.trim_end_matches(['-', '_', '—', ' ']).to_owned()
}
pub fn read(path: &Path, stem: &str) -> (String, Option<String>) {
    let mut bytes = Vec::new();
    if let Ok(file) = File::open(path) {
        let _ = file.take(16 * 1024).read_to_end(&mut bytes);
    }
    let start = &bytes[..bytes.len().min(4096)];
    // A few bytes are too little to tell legacy encodings apart. GB18030 is the likely one.
    let in_text = decode::detect(&bytes)
        .into_iter()
        .chain([crate::contract::TxtEncoding::Gb18030])
        .find_map(|e| author(&decode::decode(start, e, "").ok()?.0));
    // "《X》by：Y" is as common as "《X》 作者：Y".
    let marked = stem
        .match_indices("作者")
        .map(|(i, word)| (i, &stem[i + word.len()..]))
        .find(|(i, tail)| {
            author_tail(tail).is_some()
                || stem[..*i].trim_end().ends_with('》') && name(tail).is_some()
        })
        .or_else(|| {
            let end = stem.find('》')? + '》'.len_utf8();
            let rest = stem[end..].trim_start();
            let tail = rest
                .strip_prefix("by")
                .or_else(|| rest.strip_prefix("BY"))?;
            Some((end, tail))
        });
    let (title, in_stem, by) = match marked {
        Some((i, tail)) => (
            &stem[..i],
            name(tail.trim_start().trim_start_matches([':', '：'])),
            None,
        ),
        None => match by_author(stem) {
            Some((title, person)) => (title, None, name(person)),
            None => (stem, None, None),
        },
    };
    let author = in_stem.or(in_text).or(by);
    let title = clean(title, author.as_deref());
    (
        if title.is_empty() {
            stem.to_owned()
        } else {
            title
        },
        author,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn title(stem: &str) -> (String, Option<String>) {
        read(Path::new("no such file"), stem)
    }
    fn author_in(text: &[u8]) -> Option<String> {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("book.txt");
        std::fs::write(&path, text).unwrap();
        read(&path, "book").1
    }

    #[test]
    fn titles_from_common_file_names() {
        for (stem, expected, author) in [
            ("《三体》全集", "三体", None),
            ("《明朝那些事儿》第二部", "明朝那些事儿 第二部", None),
            (
                "《斗破苍穹》（精校版全本）作者：天蚕土豆",
                "斗破苍穹",
                Some("天蚕土豆"),
            ),
            ("《斗破苍穹》作者天蚕土豆", "斗破苍穹", Some("天蚕土豆")),
            ("《镇魂》by：priest", "镇魂", Some("priest")),
            ("读《红楼梦》有感", "读《红楼梦》有感", None),
            ("《盗墓笔记》之七星鲁王宫", "《盗墓笔记》之七星鲁王宫", None),
            ("【完结】斗破苍穹", "斗破苍穹", None),
            ("斗破苍穹【精校版】", "斗破苍穹", None),
            ("[科幻]三体", "三体", None),
            ("[三体]", "三体", None),
            ("三体（英文版）", "三体（英文版）", None),
            ("三体 作者：刘慈欣（完结）", "三体", Some("刘慈欣")),
            ("三体（作者：刘慈欣）", "三体", Some("刘慈欣")),
            ("三体(作者:刘慈欣)", "三体", Some("刘慈欣")),
            ("三体 [作者：刘慈欣]", "三体", Some("刘慈欣")),
            ("三体【作者：刘慈欣】（完结）", "三体", Some("刘慈欣")),
            ("《三体》（作者：刘慈欣）", "三体", Some("刘慈欣")),
            ("《三体》（精校版）作者：刘慈欣", "三体", Some("刘慈欣")),
            // What follows 》 can tell the books of a series apart.
            ("《斗罗大陆》II绝世唐门", "斗罗大陆 II绝世唐门", None),
            (
                "《斗罗大陆》III龙王传说（精校版）TXT全集",
                "斗罗大陆 III龙王传说",
                None,
            ),
            ("《盗墓笔记》1七星鲁王宫", "盗墓笔记 1七星鲁王宫", None),
            ("《三体》第二部 黑暗森林", "三体 第二部 黑暗森林", None),
            ("《三体》2", "三体 2", None),
            ("《三体》1-3", "三体 1-3", None),
            ("《三体》番外", "三体 番外", None),
            ("〔精校〕《红楼梦》（上）", "红楼梦（上）", None),
            ("《三体》（精校版）(下)", "三体(下)", None),
            ("《三体》_完结", "三体", None),
            ("《三体》（", "三体", None),
            ("Stand by Me", "Stand by Me", None),
            ("Step by Step", "Step by Step", None),
            ("House by the Lake", "House by the Lake", None),
            (
                "The Hobbit by J.R.R. Tolkien",
                "The Hobbit",
                Some("J.R.R. Tolkien"),
            ),
            (
                "Don Quixote by Miguel de Cervantes",
                "Don Quixote",
                Some("Miguel de Cervantes"),
            ),
        ] {
            assert_eq!(
                title(stem),
                (expected.into(), author.map(String::from)),
                "{stem}"
            );
        }
    }
    #[test]
    fn authors_from_the_first_lines() {
        for (text, expected) in [
            ("书名\n作者：[美]斯蒂芬·金\n", Some("斯蒂芬·金")),
            ("作者：（英） J. K. Rowling\n", Some("J. K. Rowling")),
            ("作者：不详\n整理：某人\n作者：王小明\n", Some("王小明")),
            ("作者：刘慈欣 类型：科幻\n", Some("刘慈欣")),
            ("《三体》（作者：刘慈欣）\n正文", Some("刘慈欣")),
            ("三体(作者:刘慈欣)\n正文", Some("刘慈欣")),
            ("作者：佚名\n正文", None),
            ("Title: Emma\nAuthor: Jane Austen\n", Some("Jane Austen")),
        ] {
            assert_eq!(author_in(text.as_bytes()).as_deref(), expected, "{text}");
        }
        // The author's name after the title is no part of it.
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("book.txt");
        std::fs::write(&path, "作者：刘慈欣\n正文").unwrap();
        for stem in [
            "《三体》刘慈欣著",
            "《三体》 - 刘慈欣",
            "《三体》（刘慈欣）",
        ] {
            assert_eq!(read(&path, stem), ("三体".into(), Some("刘慈欣".into())));
        }
        let long = format!("作者：王小明\n{}", "二愣子睁大着双眼。\n".repeat(400));
        // One damaged byte, and a file that stops in the middle of a character.
        let mut bad = long.clone().into_bytes();
        bad.insert(long.find('二').unwrap(), 0xff);
        assert_eq!(author_in(&bad).as_deref(), Some("王小明"));
        assert_eq!(
            author_in(&long.as_bytes()[..3001]).as_deref(),
            Some("王小明")
        );
        assert_eq!(
            author_in(&encoding_rs::GB18030.encode(&long).0).as_deref(),
            Some("王小明")
        );
    }
}
