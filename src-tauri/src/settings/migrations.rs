use serde_json::Value;
/// Default values of earlier releases. A settings file holds every value, so without this a
/// better default would only reach new profiles.
pub(crate) const OLD_CHAPTER_REGEX: &str = r"^[ \t　]*(?:第[0-9０-９零〇一二三四五六七八九十百千万两]+[章回节節卷集部篇](?:[ \t　:：·.、-].*)?|卷[0-9０-９一二三四五六七八九十百千]+.*|(?:Chapter|CHAPTER)\s+(?:\d+|[IVXLCDM]+)\b.*|序章|序言|楔子|引子|尾声|尾聲|后记|後記|番外.*)[ \t　]*$";
/// Replaces values that were never chosen, only written out as the default of their time.
pub fn refresh_defaults(settings: &mut Value, defaults: &Value) {
    if let Some(regex) = settings.pointer_mut("/txt/chapterRegex")
        && regex == OLD_CHAPTER_REGEX
    {
        *regex = defaults["txt"]["chapterRegex"].clone();
    }
}
// v1 is the only published schema. Future migrations are pure Value -> Value steps here.
