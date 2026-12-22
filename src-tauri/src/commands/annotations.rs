use super::library::{guarded, worker};
use crate::{AppState, contract::*, db::annotations, text_export as export};
use serde_json::Value;
use tauri::{State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

fn nullable(value: Value, field: &str) -> Result<Option<String>, AppError> {
    serde_json::from_value(value).map_err(|_| crate::db::invalid(field, "Expected string or null"))
}
#[tauri::command]
pub async fn annotations_list(
    state: State<'_, AppState>,
    book_id: Value,
) -> Result<AnnotationsListResult, AppError> {
    let book_id = nullable(book_id, "bookId")?;
    worker(state.library.clone(), "annotations_list", move |l| {
        l.db.annotations_list(book_id.as_deref())
    })
    .await
}
#[tauri::command]
#[allow(clippy::too_many_arguments)] // the fields of AnnotationAddArgs
pub async fn annotation_add(
    state: State<'_, AppState>,
    book_id: String,
    anchor: Value,
    quote: String,
    prefix: String,
    suffix: String,
    color: Value,
    note: Value,
    created_at: Option<UnixMs>,
) -> Result<Annotation, AppError> {
    let new = AnnotationAddArgs {
        book_id,
        anchor: annotations::anchor(&anchor)?,
        quote,
        prefix,
        suffix,
        color: annotations::color(&color)?,
        note: nullable(note, "note")?,
        created_at,
    };
    worker(state.library.clone(), "annotation_add", move |l| {
        l.db.annotation_add(new)
    })
    .await
}
#[tauri::command]
pub async fn annotation_update(
    state: State<'_, AppState>,
    id: String,
    expected_updated_at: UnixMs,
    patch: Value,
) -> Result<Annotation, AppError> {
    worker(state.library.clone(), "annotation_update", move |l| {
        l.db.annotation_update(&id, expected_updated_at, &patch)
    })
    .await
}
#[tauri::command]
pub async fn annotation_remove(state: State<'_, AppState>, id: String) -> Result<(), AppError> {
    worker(state.library.clone(), "annotation_remove", move |l| {
        l.db.annotation_remove(&id)
    })
    .await
}
#[tauri::command]
pub async fn annotations_replace(
    state: State<'_, AppState>,
    add: Vec<Value>,
    remove: Vec<AnnotationVersion>,
) -> Result<Vec<Annotation>, AppError> {
    worker(state.library.clone(), "annotations_replace", move |l| {
        let add = add
            .iter()
            .map(annotations::addition)
            .collect::<Result<_, _>>()?;
        l.db.annotations_replace(add, &remove)
    })
    .await
}
#[tauri::command]
pub async fn annotations_count(
    state: State<'_, AppState>,
    book_ids: Vec<String>,
) -> Result<Vec<AnnotationCount>, AppError> {
    worker(state.library.clone(), "annotations_count", move |l| {
        l.db.annotations_count(&book_ids)
    })
    .await
}
/// The user picks the place, and Windows asks before a file is replaced. The webview only ever
/// supplies a name and the text.
#[tauri::command]
pub async fn text_export(
    window: WebviewWindow,
    suggested_name: String,
    text: String,
) -> Result<Option<String>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        guarded("text_export", || {
            let name = export::file_name(&suggested_name);
            // The first type gives a name typed without an ending its ending.
            let mut types = [("Markdown", "md"), ("Text", "txt")];
            if name.ends_with(".txt") {
                types.reverse();
            }
            let mut dialog = window
                .dialog()
                .file()
                .set_parent(&window)
                .set_file_name(name);
            for (label, extension) in types {
                dialog = dialog.add_filter(label, &[extension]);
            }
            let Some(path) = dialog.blocking_save_file() else {
                return Ok(None);
            };
            let path = path
                .into_path()
                .map_err(|e| AppError::new(ErrorCode::Internal, e.to_string()))?;
            export::write(&path, &text)?;
            Ok(Some(path.to_string_lossy().into_owned()))
        })
    })
    .await
    .map_err(|e| AppError::new(ErrorCode::Internal, e.to_string()))?
}
