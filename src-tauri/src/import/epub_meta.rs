use crate::contract::{AppError, ErrorCode};
use quick_xml::{Reader, events::Event};
use std::{collections::BTreeMap, fs::File, io::Read, path::Path};
use zip::ZipArchive;

#[derive(Default, Debug)]
pub struct Metadata {
    pub title: Option<String>,
    pub author: Option<String>,
    pub language: Option<String>,
    pub drm: bool,
    pub fixed: bool,
}
#[derive(Default)]
struct Node {
    name: String,
    attributes: BTreeMap<String, String>,
    text: String,
    parent: Option<usize>,
}
pub fn invalid(reason: impl std::fmt::Display) -> AppError {
    AppError::new(ErrorCode::EpubInvalid, reason.to_string())
        .with_details(serde_json::json!({"reason":reason.to_string()}))
}
fn nodes(xml: &[u8]) -> Result<Vec<Node>, AppError> {
    let mut reader = Reader::from_reader(xml);
    let mut nodes: Vec<Node> = Vec::new();
    let mut stack: Vec<usize> = Vec::new();
    loop {
        let event = reader.read_event().map_err(invalid)?;
        let empty = matches!(event, Event::Empty(_));
        match event {
            Event::Start(e) | Event::Empty(e) => {
                if stack.len() > 128 || nodes.len() > 100_000 {
                    return Err(invalid("XML complexity limit"));
                }
                let mut attributes = BTreeMap::new();
                for a in e.attributes() {
                    let a = a.map_err(invalid)?;
                    attributes.insert(
                        String::from_utf8_lossy(a.key.as_ref()).into_owned(),
                        a.decode_and_unescape_value(reader.decoder())
                            .map(|v| v.into_owned())
                            .unwrap_or_else(|_| String::from_utf8_lossy(&a.value).into_owned()),
                    );
                }
                nodes.push(Node {
                    name: String::from_utf8_lossy(e.local_name().as_ref()).into_owned(),
                    attributes,
                    parent: stack.last().copied(),
                    text: String::new(),
                });
                if !empty {
                    stack.push(nodes.len() - 1);
                }
            }
            Event::End(_) => {
                stack.pop().ok_or_else(|| invalid("Unbalanced XML"))?;
            }
            Event::Text(t) => {
                let text = t.xml_content().map_err(invalid)?;
                let text = quick_xml::escape::unescape(&text).map_err(invalid)?;
                for i in &stack {
                    nodes[*i].text.push_str(&text);
                }
            }
            Event::CData(t) => {
                let text = t.xml_content().map_err(invalid)?;
                for i in &stack {
                    nodes[*i].text.push_str(&text);
                }
            }
            Event::GeneralRef(r) => {
                let name = r.decode().map_err(invalid)?;
                let entity = format!("&{name};");
                // HTML names such as &nbsp; are common in descriptions. One that is still
                // unknown leaves a gap in the text; it does not make the book unreadable.
                let text = quick_xml::escape::unescape(&entity).unwrap_or(" ".into());
                for i in &stack {
                    nodes[*i].text.push_str(&text);
                }
            }
            Event::Eof => break,
            // Older books carry a DOCTYPE. It is skipped: nothing it declares is loaded or expanded.
            _ => {}
        }
    }
    if !stack.is_empty() || nodes.is_empty() {
        return Err(invalid("Incomplete XML"));
    }
    Ok(nodes)
}
fn member(zip: &mut ZipArchive<File>, name: &str, limit: u64) -> Result<Vec<u8>, AppError> {
    let file = zip.by_name(name).map_err(invalid)?;
    if file.size() > limit {
        return Err(invalid("ZIP member exceeds size limit"));
    }
    let mut bytes = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(invalid)?;
    if bytes.len() as u64 > limit {
        return Err(invalid("ZIP expansion limit"));
    }
    Ok(bytes)
}
fn attr<'a>(node: &'a Node, key: &str) -> &'a str {
    node.attributes.get(key).map(String::as_str).unwrap_or("")
}
fn resource(base: &str, href: &str) -> Option<String> {
    let raw = href.split('#').next()?.split('?').next()?;
    let mut bytes = Vec::with_capacity(raw.len());
    let mut input = raw.as_bytes().iter().copied();
    while let Some(byte) = input.next() {
        bytes.push(if byte == b'%' {
            let hi = (input.next()? as char).to_digit(16)?;
            let lo = (input.next()? as char).to_digit(16)?;
            (hi * 16 + lo) as u8
        } else {
            byte
        });
    }
    let href = String::from_utf8(bytes).ok()?;
    if href.contains([':', '\\', '\0']) || href.starts_with('/') {
        return None;
    }
    let mut parts: Vec<&str> = base
        .rsplit_once('/')
        .map(|(p, _)| p.split('/').collect())
        .unwrap_or_default();
    for part in href.split('/') {
        match part {
            "." | "" => {}
            ".." => {
                parts.pop()?;
            }
            _ => parts.push(part),
        }
    }
    Some(parts.join("/"))
}
struct Package {
    zip: ZipArchive<File>,
    opf_path: String,
    opf: Vec<Node>,
}
impl Package {
    fn open(path: &Path) -> Result<Self, AppError> {
        let mut zip = ZipArchive::new(File::open(path).map_err(invalid)?).map_err(invalid)?;
        if zip.len() > 10_000 {
            return Err(invalid("Too many ZIP members"));
        }
        let mut expanded = 0u64;
        for i in 0..zip.len() {
            expanded = expanded
                .checked_add(zip.by_index(i).map_err(invalid)?.size())
                .ok_or_else(|| invalid("ZIP size overflow"))?;
            if expanded > 1_073_741_824 {
                return Err(invalid("ZIP total expansion limit"));
            }
        }
        let container = nodes(&member(&mut zip, "META-INF/container.xml", XML_LIMIT)?)?;
        let opf_path = container
            .iter()
            .find(|n| n.name == "rootfile")
            .map(|n| attr(n, "full-path").to_owned())
            .filter(|p| !p.is_empty())
            .ok_or_else(|| invalid("Missing OPF rootfile"))?;
        let opf = nodes(&member(&mut zip, &opf_path, XML_LIMIT)?)?;
        if !opf.iter().any(|n| n.name == "package") {
            return Err(invalid("Missing OPF package"));
        }
        Ok(Self { zip, opf_path, opf })
    }
    fn has(&self, name: &str) -> bool {
        self.zip.index_for_name(name).is_some()
    }
    /// Elements directly inside one of the named parents, in document order.
    fn children<'a>(&'a self, parents: &'a [&str]) -> impl Iterator<Item = &'a Node> {
        self.opf.iter().filter(|n| {
            n.parent
                .is_some_and(|i| parents.contains(&self.opf[i].name.as_str()))
        })
    }
    // Books from before OEB 1.2 wrap their Dublin Core elements once more.
    fn metadata(&self) -> impl Iterator<Item = &Node> {
        self.children(&["metadata", "dc-metadata"])
    }
    fn texts(&self, name: &str) -> impl Iterator<Item = (&Node, String)> {
        self.metadata()
            .filter(move |n| n.name == name)
            .map(|n| (n, collapse(&n.text)))
            .filter(|(_, text)| !text.is_empty())
    }
    /// The people who wrote the book. Translators, editors and tools are listed as creators
    /// too, but marked with another role.
    fn author(&self) -> Option<String> {
        let role = |creator: &Node| {
            let own = creator
                .attributes
                .iter()
                .find(|(key, _)| *key == "role" || key.ends_with(":role"))
                .map(|(_, value)| value.trim().to_ascii_lowercase());
            let id = attr(creator, "id");
            own.or_else(|| {
                self.metadata()
                    .find(|n| {
                        !id.is_empty()
                            && attr(n, "property") == "role"
                            && attr(n, "refines").strip_prefix('#') == Some(id)
                    })
                    .map(|n| n.text.trim().to_ascii_lowercase())
            })
            .unwrap_or_default()
        };
        let creators: Vec<_> = self
            .texts("creator")
            .map(|(node, name)| (role(node), name))
            .collect();
        let known = creators.iter().any(|(role, _)| role == "aut");
        let names: Vec<_> = creators
            .into_iter()
            .filter(|(role, _)| !known || role == "aut" || role.is_empty())
            .map(|(_, name)| name)
            .collect();
        (!names.is_empty()).then(|| names.join(", "))
    }
    fn fixed_layout(&mut self) -> bool {
        if self.metadata().any(|n| {
            n.name == "meta"
                && attr(n, "property") == "rendition:layout"
                && attr(n, "refines").is_empty()
                && n.text.trim() == "pre-paginated"
        }) {
            return true;
        }
        // Reflowable books may fix single pages, usually the cover. Only a book that fixes
        // all of them is a fixed-layout book.
        let pages: Vec<_> = self
            .children(&["spine"])
            .filter(|n| n.name == "itemref" && attr(n, "linear") != "no")
            .map(|n| {
                attr(n, "properties")
                    .split_whitespace()
                    .any(|p| p == "rendition:layout-pre-paginated")
            })
            .collect();
        if !pages.is_empty() && pages.iter().all(|fixed| *fixed) {
            return true;
        }
        // Vendor files are hints: one that cannot be read changes nothing.
        [
            "META-INF/com.apple.ibooks.display-options.xml",
            "META-INF/com.kobobooks.display-options.xml",
        ]
        .into_iter()
        .any(|name| {
            member(&mut self.zip, name, XML_LIMIT)
                .and_then(|bytes| nodes(&bytes))
                .is_ok_and(|options| {
                    options.iter().any(|n| {
                        n.name == "option"
                            && attr(n, "name") == "fixed-layout"
                            && n.text.trim().eq_ignore_ascii_case("true")
                    })
                })
        })
    }
    /// ZIP names of images that may be the cover, the most trustworthy declaration first.
    fn cover_names(&mut self) -> Vec<String> {
        struct Item {
            id: String,
            name: String,
            image: bool,
            declared: bool,
        }
        let items: Vec<_> = self
            .children(&["manifest"])
            .filter(|n| n.name == "item")
            .filter_map(|n| {
                let name = resource(&self.opf_path, attr(n, "href"))?;
                Some(Item {
                    id: attr(n, "id").to_owned(),
                    image: attr(n, "media-type").starts_with("image/") || is_image(&name),
                    declared: attr(n, "properties")
                        .split_whitespace()
                        .any(|p| p == "cover-image"),
                    name,
                })
            })
            .collect();
        let mut found: Vec<String> = items
            .iter()
            .filter(|i| i.declared && i.image)
            .map(|i| i.name.clone())
            .collect();
        // <meta name="cover"> should hold a manifest id; many books put a path there.
        let mut pointers: Vec<String> = self
            .opf
            .iter()
            .filter(|n| n.name == "meta" && attr(n, "name") == "cover")
            .filter_map(|n| {
                let content = attr(n, "content");
                items
                    .iter()
                    .find(|i| i.id == content)
                    .map(|i| i.name.clone())
                    .or_else(|| resource(&self.opf_path, content))
            })
            .collect();
        pointers.extend(
            self.children(&["guide"])
                .filter(|n| attr(n, "type").eq_ignore_ascii_case("cover"))
                .filter_map(|n| resource(&self.opf_path, attr(n, "href"))),
        );
        for name in pointers {
            if is_image(&name) || items.iter().any(|i| i.image && i.name == name) {
                found.push(name);
            } else {
                found.extend(self.page_image(&name, false));
            }
        }
        found.extend(
            items
                .iter()
                .filter(|i| {
                    let file = i.name.rsplit('/').next().unwrap_or_default();
                    i.image && (names_cover(&i.id) || names_cover(file))
                })
                .map(|i| i.name.clone()),
        );
        let first = self
            .children(&["spine"])
            .find(|n| n.name == "itemref")
            .and_then(|n| items.iter().find(|i| i.id == attr(n, "idref")));
        if let Some(first) = first {
            found.extend(self.page_image(&first.name, true));
        }
        let mut seen = std::collections::HashSet::new();
        found.retain(|name| self.has(name) && seen.insert(name.clone()));
        found
    }
    /// The first image of a page. With `only`, just when the page is nothing but an image, so
    /// that an ornament on a title page is not taken for the cover.
    fn page_image(&mut self, page: &str, only: bool) -> Option<String> {
        let page_nodes = nodes(&member(&mut self.zip, page, XML_LIMIT).ok()?).ok()?;
        if only
            && page_nodes
                .iter()
                .any(|n| n.name == "body" && !n.text.trim().is_empty())
        {
            return None;
        }
        page_nodes.iter().find_map(|n| {
            let href = match n.name.as_str() {
                "img" => attr(n, "src"),
                "image" => n
                    .attributes
                    .iter()
                    .find(|(key, _)| *key == "href" || key.ends_with(":href"))
                    .map(|(_, value)| value.as_str())?,
                _ => return None,
            };
            resource(page, href).filter(|name| is_image(name))
        })
    }
}
const XML_LIMIT: u64 = 4 * 1024 * 1024;
/// Titles are often broken over several indented lines in the file.
fn collapse(text: &str) -> String {
    text.split(|c: char| c.is_ascii_whitespace())
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
        .trim()
        .to_owned()
}
fn is_image(name: &str) -> bool {
    Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| {
            ["jpg", "jpeg", "png", "gif", "webp"].contains(&e.to_ascii_lowercase().as_str())
        })
}
fn names_cover(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    name.contains("cover")
        && !["discover", "recover", "back"]
            .iter()
            .any(|w| name.contains(w))
}
/// The images that may be the book's cover, best first, read one at a time.
pub fn covers(path: &Path) -> Result<impl Iterator<Item = Vec<u8>>, AppError> {
    let mut package = Package::open(path)?;
    let names = package.cover_names();
    Ok(names
        .into_iter()
        .filter_map(move |name| member(&mut package.zip, &name, 16 * 1024 * 1024).ok()))
}
pub fn read(path: &Path) -> Result<Metadata, AppError> {
    let mut package = Package::open(path)?;
    let first = |name: &str| package.texts(name).next().map(|(_, text)| text);
    let mut meta = Metadata {
        title: first("title"),
        author: package.author(),
        language: first("language"),
        ..Default::default()
    };
    meta.fixed = package.fixed_layout();
    if package.has("META-INF/encryption.xml") {
        let encryption = nodes(&member(
            &mut package.zip,
            "META-INF/encryption.xml",
            XML_LIMIT,
        )?)?;
        meta.drm = encryption.iter().any(|n| {
            n.name == "EncryptionMethod"
                && !matches!(
                    attr(n, "Algorithm"),
                    "http://www.idpf.org/2008/embedding" | "http://ns.adobe.com/pdf/enc#RC"
                )
        });
        // An encrypted resource without a declared method cannot be assumed safe.
        if encryption.iter().any(|n| n.name == "EncryptedData")
            && !encryption.iter().any(|n| n.name == "EncryptionMethod")
        {
            meta.drm = true;
        }
    }
    Ok(meta)
}
