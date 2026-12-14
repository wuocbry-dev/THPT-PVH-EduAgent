// Bảng endpoint → quyền: nguồn duy nhất cho security.e2e-spec.ts (route thật ↔ bảng, 401, tài khoản không quyền)
// và role-matrix.e2e-spec.ts (mọi endpoint × mọi vai trò). docs/04-bang-endpoint-quyen.md được viết từ bảng này.

export type Access = 'public' | 'self' | 'student' | string[];

//   public  = không cần đăng nhập (đã có biện pháp riêng: rate limit, secret, chỉ dữ liệu đã công bố)
//   self    = cần đăng nhập, chỉ thao tác trên dữ liệu của chính mình (hoặc từng thao tác tự kiểm quyền trong tool)
//   student = cần đăng nhập và là học sinh (vai trò khác 403)
//   [..]    = cần ít nhất các quyền này (service gọi assertPermission/can; một số còn kiểm tra quyền sở hữu)
// Bước 38: mọi vai trò nhân sự (học sinh không có quyền nào).
const STAFF = ['role:ADMIN|role:PRINCIPAL|role:EDITOR|role:LIBRARIAN|role:TEACHER'];

export const ROUTES: Record<string, Access> = {
  'POST /auth/login': 'public',
  'POST /auth/activate': 'public', // mã kích hoạt dùng một lần; giới hạn theo IP và mã đăng nhập
  'POST /auth/refresh': 'public',
  'POST /auth/logout': 'public',
  'GET /auth/me': 'self',
  'POST /auth/change-password': 'self',
  'POST /auth/forgot-password': 'public',
  'POST /auth/reset-password': 'public',

  // Bước 43: email nhận thông báo (đã xác minh mới gửi), cài đặt nhận tin của chính mình; link xác minh/huỷ nhận là token mờ.
  'GET /me/notify-email': 'self',
  'PUT /me/notify-email': 'self', // gửi link xác minh (5 link/ngày/người)
  'DELETE /me/notify-email': 'self',
  'POST /me/notify-email/resend': 'self',
  'POST /me/login-email/verify': 'self', // email đăng nhập do trường cấp (cả học sinh); chưa có email → 400
  'PUT /me/notify-email/login': STAFF, // bật/tắt đăng nhập bằng email cá nhân đã xác minh (nhập lại mật khẩu); học sinh → 403
  'PUT /users/:id/notify-email-login': ['user:manage'], // quản trị bật/tắt hộ cho nhân sự (bàn giao tài khoản)
  'GET /me/notification-preferences': 'self',
  'PUT /me/notification-preferences': 'self',
  'POST /public/email/verify': 'public', // token một lần 24 giờ, mọi lỗi cùng một câu; giới hạn theo IP
  'POST /public/email/unsubscribe': 'public', // token huỷ nhận (mã hoá, không chứa địa chỉ); GET không đổi gì
  'POST /email-verification/bulk': ['user:manage'], // gửi link xác minh email đăng nhập hàng loạt, giãn theo hàng đợi
  'GET /monitoring/email': ['system:read'],

  'GET /academic/me': 'self', // chỉ thông tin học vụ của chính mình
  'GET /academic/school-years': ['academic:manage'],
  'POST /academic/school-years': ['academic:manage'],
  'PATCH /academic/school-years/:id': ['academic:manage'],
  'DELETE /academic/school-years/:id': ['academic:manage'],
  'GET /academic/semesters': ['academic:manage'],
  'POST /academic/semesters': ['academic:manage'],
  'PATCH /academic/semesters/:id': ['academic:manage'],
  'DELETE /academic/semesters/:id': ['academic:manage'],
  'GET /academic/grades': ['academic:manage'],
  'GET /academic/departments': ['academic:manage'],
  'POST /academic/departments': ['academic:manage'],
  'PATCH /academic/departments/:id': ['academic:manage'],
  'DELETE /academic/departments/:id': ['academic:manage'],
  'GET /academic/subjects': ['academic:manage'],
  'POST /academic/subjects': ['academic:manage'],
  'PATCH /academic/subjects/:id': ['academic:manage'],
  'DELETE /academic/subjects/:id': ['academic:manage'],
  'GET /academic/rooms': ['academic:manage'],
  'POST /academic/rooms': ['academic:manage'],
  'PATCH /academic/rooms/:id': ['academic:manage'],
  'DELETE /academic/rooms/:id': ['academic:manage'],
  'GET /academic/teachers': ['academic:manage'],
  'GET /academic/classes': ['academic:manage'],
  'POST /academic/classes': ['academic:manage'],
  'PATCH /academic/classes/sessions': ['academic:manage'],
  'PATCH /academic/classes/:id': ['academic:manage'],
  'DELETE /academic/classes/:id': ['academic:manage'],
  'GET /academic/classes/:id/students': ['academic:manage'], // hoặc giáo viên chủ nhiệm đúng lớp
  'POST /academic/students/:userId/transfer': ['academic:manage'],
  'POST /academic/students/:userId/leave': ['academic:manage'],
  'POST /academic/students/:userId/return': ['academic:manage'],
  'GET /academic/students/:userId/transfers': ['academic:manage'], // hoặc giáo viên chủ nhiệm lớp hiện tại của học sinh

  'POST /agent/chat': STAFF, // bước 41: học sinh → 403, dùng /study/ask
  'POST /agent/chat/stream': STAFF, // bước 42: như /agent/chat, trả theo luồng SSE; kiểm tra trước khi mở luồng
  'GET /agent/status': STAFF, // bước 42: công tắc + số lệnh còn lại của chính người hỏi (bong bóng chat)
  'POST /agent/feedback': 'self', // bước 42: 👍/👎 lượt của chính mình (lượt người khác → 404); không có nội dung
  'GET /study/status': 'student', // bước 41: Trợ lý học tập – bật/tắt, lý do khoá, số câu đã hỏi hôm nay
  'POST /study/ask/stream': 'student', // bước 42: theo luồng SSE, cùng kiểm tra với /study/ask
  'POST /study/ask': 'student', // bước 41: chỉ học sinh đang học; chỉ tìm trong tài liệu em được đọc; khoá khi đang làm trắc nghiệm dở
  'GET /agent/actions': 'self',
  'POST /agent/actions/:id/confirm': 'self',
  'POST /agent/actions/:id/cancel': 'self',
  // Bước 38: bản tin sáng và tác vụ định kỳ của chính mình; chỉ nhân sự (học sinh 403). Tạo tác vụ chỉ qua Trợ lý AI + xác nhận.
  'GET /agent/brief': STAFF,
  'PUT /agent/brief': STAFF,
  'GET /agent/brief/preview': STAFF,
  'GET /agent/routines': STAFF,
  'PATCH /agent/routines/:id': STAFF, // chỉ tác vụ của mình (người khác 404)
  'DELETE /agent/routines/:id': STAFF,
  'POST /agent/routines/:id/run': STAFF, // chạy thử ngay, 5 lần/giờ
  // Bước 39: bản tin việc hằng tuần (bật/tắt chỉ với task:assign; người khác xem được trạng thái không có).
  'GET /agent/task-digest': STAFF,
  'PUT /agent/task-digest': ['task:assign'],

  'GET /audit-logs': ['system:read'],
  'GET /audit-logs/filters': ['system:read'],
  'POST /audit-logs/export': ['setting:manage'], // bước 37: CSV, nhập lại mật khẩu, tối đa 1 năm, giới hạn tần suất

  'GET /categories': 'public',
  'POST /categories': ['post:approve'],
  'PATCH /categories/:id': ['post:approve'],
  'DELETE /categories/:id': ['post:approve'],

  'GET /contacts/form-token': 'public', // bước 37: token ký kèm thời điểm mở form, không lưu gì
  'POST /contacts': 'public',
  'GET /contacts': ['post:approve'],
  'PATCH /contacts/:id/status': ['post:approve'],
  'POST /contacts/:id/replies': ['post:approve'], // bước 37: email qua MailService hoặc ghi chú cuộc gọi

  'GET /events': 'public',
  'GET /events/mine': 'self', // sự kiện toàn trường + đúng đối tượng (bước 20)
  'GET /events/targets': ['post:approve'],
  'POST /events': ['post:approve'],
  'PATCH /events/:id': ['post:approve'],
  'DELETE /events/:id': ['post:approve'],

  'POST /media/presign': ['post:create'],
  'POST /media/:id/complete': ['post:create'],
  'GET /media': ['post:create'],
  'DELETE /media/:id': ['post:create'],
  'PUT /media/local-upload/:id': 'public', // xác thực bằng token HMAC trong query
  'GET /media/files/:name': 'public',

  'GET /posts/manage': ['post:create'],
  'GET /posts/manage/:id': ['post:create'],
  'POST /posts': ['post:create'],
  'PATCH /posts/:id': ['post:create'],
  'GET /posts/:id/revisions': ['post:create'], // bước 36: tác giả, post:approve hoặc post:edit:any
  'GET /posts/:id/revisions/compare': ['post:create'],
  'POST /posts/:id/revisions/:version/restore': ['post:create'], // nháp/bị từ chối: tác giả; chờ duyệt/hẹn giờ/đã đăng: post:edit:any
  'POST /posts/:id/submit': ['post:create'],
  'POST /posts/:id/approve': ['post:approve', 'post:schedule'],
  'POST /posts/:id/reject': ['post:approve'],
  'POST /posts/:id/reschedule': ['post:schedule'],
  'POST /posts/:id/publish': ['post:schedule'],
  'POST /posts/:id/cancel-schedule': ['post:schedule'],
  'POST /posts/:id/unpublish': ['post:unpublish'],
  'POST /posts/:id/restore': ['post:unpublish'],
  'DELETE /posts/:id': ['post:create|post:delete'], // nháp: tác giả (post:create); bài đã gỡ: post:delete (chỉ BGH)

  'GET /public/posts': 'public',
  'GET /public/posts/:slug': 'public',
  'POST /public/posts/:slug/view': 'public',
  'GET /public/posts/:slug/attachments/:mediaId': 'public', // bước 30: tệp đính kèm của bài đã đăng, luôn tải về
  'GET /public/admission': 'public',
  'GET /public/settings': 'public',
  'GET /public/gallery': 'public',
  'GET /public/stats': 'public', // bước 49: chỉ tổng số (học sinh đang học, lớp, tài liệu khách xem được, sự kiện sắp tới)
  'GET /public/grades': 'public', // bước 57: mục Khối lớp – 3 khối năm hiện hành, chỉ tổng số, không chủ nhiệm/sĩ số lớp/dữ liệu cá nhân
  'GET /public/videos': 'public', // bước 49: video trong kho + id YouTube của bài đã đăng, tối đa 8
  'POST /public/ask/stream': 'public', // bước 42: theo luồng SSE; tối đa 3 luồng đang chạy mỗi IP
  'POST /public/ask': 'public', // bước 41: "Hỏi nhà trường" – chỉ tool đọc dữ liệu công khai; công tắc agent.public_enabled, câu/giờ/IP, trần chi phí riêng

  'GET /roster/templates/:kind': ['student:import|academic:manage'], // mẫu giáo viên vẫn cần student:import
  'POST /roster/import/:kind/preview': ['student:import'],
  'POST /roster/classes/:classId/import/preview': ['academic:manage'],
  'POST /roster/classes/:classId/students': ['academic:manage'],
  'POST /roster/import/:previewId/confirm': ['student:import|academic:manage'], // bản cả trường: student:import; theo lớp: academic:manage
  'POST /roster/users/:userId/activation-code': ['student:import'], // hoặc giáo viên chủ nhiệm của học sinh đó
  'POST /roster/classes/:classId/activation-codes': ['academic:manage'], // hoặc giáo viên chủ nhiệm đúng lớp

  'GET /roles': ['user:manage'],
  'PUT /roles/:code/permissions': ['user:manage'],

  'GET /settings': ['system:read'],
  'PATCH /settings': ['setting:manage'],
  'GET /settings/media': ['system:read'], // bước 49: ảnh/video tải từ máy lên cho banner trang chủ
  'POST /settings/media/presign': ['setting:manage'],
  'POST /settings/media/:id/complete': ['setting:manage'],
  'DELETE /settings/media/:id': ['setting:manage'],

  'GET /system/health': 'public',
  'GET /system/status': ['system:read'],
  'GET /system/dashboard': 'self',
  'GET /system/overview': ['academic:manage'],

  'GET /tasks/deadlines': ['task:read:all|task:read:own'],
  'GET /tasks/assignees': ['task:assign|task:read:all'],
  'GET /tasks': ['task:read:all|task:read:own'],
  'GET /tasks/:id': ['task:read:all|task:read:own'],
  'POST /tasks': ['task:assign'],
  'PATCH /tasks/:id': ['task:assign'],
  'PATCH /tasks/:id/status': ['task:assign|task:read:own|task:read:all'], // người được giao tự đổi trạng thái việc của mình
  'DELETE /tasks/:id': ['task:assign'],
  // Bước 37: giao việc nhiều người, tiến độ, nhắc, trao đổi, nộp kết quả (tệp ở kho riêng tư)
  'GET /tasks/assignee-groups': ['task:assign'],
  'GET /tasks/:id/progress': ['task:assign|task:read:all'],
  'POST /tasks/:id/assignees': ['task:assign'],
  'DELETE /tasks/:id/assignees/:userId': ['task:assign'],
  'POST /tasks/:id/remind': ['task:assign'], // tối đa 1 lần/ngày mỗi việc
  'GET /tasks/:id/thread': ['task:assign|task:read:own|task:read:all'], // người nhận: luồng của mình; người giao: mọi luồng
  'POST /tasks/:id/comments': ['task:assign|task:read:own|task:read:all'], // tin chung chỉ người giao viết
  'POST /tasks/:id/submissions': ['task:assign|task:read:own|task:read:all'], // chỉ người nhận còn trong việc
  'POST /tasks/:id/files/:fileId/access': ['task:assign|task:read:own|task:read:all'], // chỉ người nộp và người giao; khác → 404
  'POST /private-files/presign': 'self', // mục TASK_SUBMISSION cần quyền việc, ANNOUNCEMENT cần announcement:send
  'POST /private-files/:id/complete': 'self', // chỉ chủ tệp
  'PUT /private-files/local-upload/:id': 'public', // chỉ driver local; token HMAC `put` trong query
  'GET /private-files/files/:id': 'public', // chỉ driver local; token HMAC `get` hết hạn 5 phút, cấp sau khi kiểm tra quyền

  'POST /telegram/webhook': 'public',
  'GET /timetable/frame': 'self',
  'PUT /timetable/frame': ['timetable:manage|setting:manage'], // hoặc setting:manage (ADMIN)
  'GET /timetable/versions': ['timetable:read'],
  'POST /timetable/versions': ['timetable:manage'],
  'DELETE /timetable/versions/:id': ['timetable:manage'],
  'POST /timetable/versions/:id/publish': ['timetable:manage'],
  'GET /timetable/versions/:id/slots': ['timetable:read'],
  'POST /timetable/versions/:id/slots': ['timetable:manage'],
  'GET /timetable/versions/:id/options': ['timetable:read'],
  'GET /timetable/versions/:id/stats': ['timetable:read'],
  'PATCH /timetable/slots/:id': ['timetable:manage'],
  'DELETE /timetable/slots/:id': ['timetable:manage'],
  'GET /timetable/fixed': 'self',
  'POST /timetable/fixed': ['timetable:manage'],
  'DELETE /timetable/fixed/:id': ['timetable:manage'],
  'GET /timetable/unavailability': ['timetable:read'],
  'GET /timetable/unavailability/mine': 'self',
  'PUT /timetable/unavailability/mine': 'self', // chỉ giáo viên (có hồ sơ giáo viên)
  'GET /timetable/view/mine': 'self',
  'GET /timetable/view/class/:classId': 'self', // BGH (timetable:read) mọi lớp; học sinh lớp mình; giáo viên lớp mình dạy
  'GET /timetable/view/teacher/:teacherId': 'self', // BGH (timetable:read) mọi giáo viên; giáo viên chỉ của mình
  'GET /timetable/export': ['timetable:read'],
  // Bước 40: gợi ý xếp lịch (hàng đợi timetable, worker_threads), khoá ô, giáo viên nghỉ, dạy thay theo ngày – chỉ BGH.
  'POST /timetable/suggestions': ['timetable:manage'],
  'GET /timetable/suggestions': ['timetable:manage'],
  'GET /timetable/suggestions/:id': ['timetable:manage'],
  'POST /timetable/suggestions/:id/cancel': ['timetable:manage'],
  'POST /timetable/suggestions/:id/retry': ['timetable:manage'],
  'PATCH /timetable/slots/:id/lock': ['timetable:manage'],
  'POST /timetable/versions/:id/lock-all': ['timetable:manage'],
  'GET /timetable/absences': ['timetable:read'],
  'GET /timetable/absences/lessons': ['timetable:read'],
  'POST /timetable/absences': ['timetable:manage'],
  'DELETE /timetable/absences/:id': ['timetable:manage'],
  'GET /timetable/substitutions': ['timetable:read'],
  'GET /timetable/substitutions/stats': ['timetable:read'],
  'GET /timetable/substitutions/export': ['timetable:read'],
  'POST /timetable/substitutions': ['timetable:manage'],
  'PATCH /timetable/substitutions/:id': ['timetable:manage'],
  'DELETE /timetable/substitutions/:id': ['timetable:manage'],

  'GET /teaching/quotas': ['teaching:read'],
  'PUT /teaching/quotas': ['teaching:assign'],
  'PUT /teaching/quotas/class': ['teaching:assign'],
  'GET /teaching/assignments': ['teaching:read'],
  'POST /teaching/assignments': ['teaching:assign'],
  'POST /teaching/assignments/copy': ['teaching:assign'],
  'PATCH /teaching/assignments/:id': ['teaching:assign'],
  'POST /teaching/assignments/:id/reassign': ['teaching:assign'], // bước 36: đổi giáo viên giữa năm
  'DELETE /teaching/assignments/:id': ['teaching:assign'],
  'GET /teaching/summary': ['teaching:read'],
  'GET /teaching/summary/export': ['teaching:read'],
  'GET /teaching/mine': 'self', // chỉ phân công của chính mình
  'PUT /teaching/teachers/:userId/quota': ['teaching:assign'],

  // Điểm (bước 18): ngoài quyền còn kiểm tra phạm vi phân công lớp–môn–học kỳ trong service; ADMIN không có quyền điểm.
  'GET /scores/context': ['score:enter|assessment:manage|score:read:all'], // hoặc assessment:manage / score:read:all
  'GET /scores/progress': ['score:read:all'],
  'GET /scores/assessments': ['score:enter|score:read:all'], // hoặc score:read:all (BGH xem mọi đợt)
  'POST /scores/assessments': ['score:enter|assessment:manage'], // thường xuyên; giữa kỳ/cuối kỳ cần assessment:manage
  'PATCH /scores/assessments/:id': ['score:enter|assessment:manage'], // người tạo đợt thường xuyên, hoặc assessment:manage
  'DELETE /scores/assessments/:id': ['score:enter|assessment:manage'], // như trên; đã có lịch sử điểm thì không xoá được
  'GET /scores/assessments/:id/cancel-preview': ['score:enter|assessment:manage'], // bước 36
  'POST /scores/assessments/:id/cancel': ['score:enter|assessment:manage'], // chưa công bố: người tạo đợt TX hoặc BGH; đã công bố: chỉ BGH
  'POST /scores/assessments/:id/restore': ['assessment:manage'],
  'GET /scores/assessments/:id/classes/:classId': ['score:enter|score:read:all'], // trong phạm vi phân công, hoặc score:read:all
  'PUT /scores/assessments/:id/classes/:classId': ['score:enter'], // chỉ giáo viên được phân công, trong hạn nhập
  'POST /scores/assessments/:id/classes/:classId/publish': ['score:enter|assessment:manage'], // hoặc assessment:manage
  'PUT /scores/assessments/:id/classes/:classId/exemptions/:studentId': ['assessment:manage'],
  'GET /scores/assessments/:id/classes/:classId/template': ['score:enter'],
  'POST /scores/assessments/:id/classes/:classId/import/preview': ['score:enter'],
  'POST /scores/import/:previewId/confirm': ['score:enter'],
  // Bước 19 – xem điểm, thống kê, hạn nhập/khoá sổ, điều chỉnh sau hạn.
  'GET /scores/me': 'student', // chỉ học sinh, chỉ điểm của chính mình đã công bố
  'GET /scores/students/:studentId/report': ['score:read:all|score:enter'], // hoặc chủ nhiệm lớp hiện tại của học sinh (score:enter)
  'GET /scores/gradebook': ['score:enter|score:read:all'], // giáo viên được phân công / chủ nhiệm (đã công bố) / score:read:all
  'GET /scores/gradebook/export': ['score:enter|score:read:all'], // như trên
  'GET /scores/classes/:classId/summary': ['score:enter|score:read:all'], // chủ nhiệm lớp, hoặc score:read:all
  'GET /scores/classes/:classId/summary/export': ['score:enter|score:read:all'], // như trên
  'GET /scores/stats': ['score:read:all'],
  'GET /scores/formula': 'self', // công thức ĐTB, không chứa điểm của ai
  'PUT /scores/formula': ['assessment:manage|setting:manage'], // hoặc setting:manage (ADMIN)
  'GET /scores/locks': ['score:read:all|assessment:manage'], // hoặc assessment:manage
  'PUT /scores/deadlines': ['assessment:manage'],
  'PUT /scores/locks/:semesterId': ['assessment:manage'],
  'GET /scores/adjustments': ['score:enter|assessment:manage'], // giáo viên: của mình; assessment:manage: mọi đề nghị
  'POST /scores/adjustments': ['score:enter'], // giáo viên được phân công, đợt đã khoá
  'POST /scores/adjustments/:id/approve': ['assessment:manage'],
  'POST /scores/adjustments/:id/reject': ['assessment:manage'],
  'POST /scores/adjustments/:id/cancel': ['score:enter'], // chính người gửi
  'GET /scores/adjustments/reopens': ['assessment:manage'], // bước 35: lần mở lại điều chỉnh điểm năm cũ còn hiệu lực
  'POST /scores/adjustments/reopens': ['assessment:manage'], // mở lại cho một lớp của năm học đã kết thúc
  'GET /scores/ranking': 'self', // quy tắc xếp loại, không chứa kết quả của ai
  'PUT /scores/ranking': ['assessment:manage|setting:manage'], // hoặc setting:manage (ADMIN)

  // Rèn luyện và tổng kết (bước 34): ADMIN không có quyền nào.
  'GET /conduct/classes/:classId': ['score:enter|score:read:all'], // chủ nhiệm lớp, hoặc score:read:all
  'PUT /conduct/classes/:classId': ['score:enter'], // chỉ chủ nhiệm lớp, còn hạn hoặc được BGH mở lại
  'POST /conduct/classes/:classId/reopen': ['assessment:manage'],
  'GET /term-results/me': 'student', // chỉ học sinh, chỉ kỳ đã công bố
  'GET /term-results/summary': ['score:read:all'],
  'GET /term-results/summary/export': ['score:read:all'],
  'GET /term-results/classes/:classId': ['score:enter|score:read:all'], // chủ nhiệm lớp, hoặc score:read:all
  'GET /term-results/classes/:classId/export': ['score:enter|score:read:all'], // như trên
  'GET /term-results/students/:studentId': ['score:read:all|score:enter'], // hoặc chủ nhiệm lớp hiện tại của học sinh
  'PUT /term-results/students/:studentId/summer': ['assessment:manage'],
  'POST /term-results/finalize': ['assessment:manage'],
  'POST /term-results/publish': ['assessment:manage'],
  // Bước 53: phiếu liên lạc. Đợt do BGH tạo; GVCN (chủ nhiệm lớp, score:enter) nhập/gửi/nhắc; BGH xem lớp, không ghi.
  'GET /report-periods': ['score:enter|score:read:all'], // score:enter: chỉ khi có lớp chủ nhiệm trong năm
  'POST /report-periods': ['assessment:manage'],
  'PATCH /report-periods/:id': ['assessment:manage'],
  'DELETE /report-periods/:id': ['assessment:manage'],
  'GET /report-periods/:id/progress': ['score:read:all'],
  'GET /report-periods/:id/classes/:classId': ['score:enter|score:read:all'], // chủ nhiệm lớp, hoặc score:read:all (chỉ xem)
  'PUT /report-periods/:id/classes/:classId/entries': ['score:enter'], // chỉ chủ nhiệm lớp, đợt giữa kỳ
  'POST /report-periods/:id/classes/:classId/send': ['score:enter'], // chỉ chủ nhiệm lớp
  'GET /report-periods/:id/classes/:classId/cards': ['score:enter|score:read:all'], // như trên (để in)
  'POST /report-periods/:id/classes/:classId/remind': ['score:enter'], // chỉ chủ nhiệm lớp, kênh web, 1 lần/ngày
  'GET /report-cards/me': 'student', // phiếu của chính em (cha mẹ xem bằng tài khoản của em)
  'GET /report-cards/me/:periodId': 'student',
  'POST /report-cards/me/:periodId/ack': 'student', // xác nhận đã xem (phiên bản hiện hành)
  // Bước 54: mạng xã hội. Quản trị kết nối Fanpage (setting:manage, nhập lại mật khẩu); BGH/biên tập soạn và đăng (social:publish).
  'GET /social/accounts': ['system:read|social:publish'],
  'PUT /social/accounts/facebook': ['setting:manage'], // + nhập lại mật khẩu; quyền kiểm trước khi đọc body
  'POST /social/accounts/facebook/check': ['setting:manage'],
  'DELETE /social/accounts/facebook': ['setting:manage'], // + nhập lại mật khẩu
  'POST /social/cards': ['social:publish'], // vẽ ảnh thẻ theo mẫu của trường
  'GET /social/sources': ['social:publish'], // trang soạn: nguồn, ảnh của bài, các lần đã chia sẻ
  'GET /social/posts': ['social:publish'],
  'POST /social/posts': ['social:publish'],
  'POST /social/posts/ai-text': ['social:publish'], // "Viết giúp bằng AI", không lưu
  'GET /social/posts/:id': ['social:publish'],
  'PATCH /social/posts/:id': ['social:publish'],
  'POST /social/posts/:id/schedule': ['social:publish'],
  'POST /social/posts/:id/cancel': ['social:publish'],
  'DELETE /social/posts/:id/targets/facebook': ['social:publish'], // gỡ bài đã lên Fanpage
  'POST /social/posts/:id/targets/zalo/done': ['social:publish'],
  'POST /social/posts/:id/targets/zalo/skip': ['social:publish'],
  // Bước 55: lịch nội dung, dịp riêng, hồ sơ trường, chuẩn bị bài theo dịp, xem trước nhiều ảnh (không lưu kho).
  'GET /social/occasions': ['social:publish'],
  'POST /social/occasions/custom': ['social:publish'],
  'PATCH /social/occasions/custom/:id': ['social:publish'],
  'DELETE /social/occasions/custom/:id': ['social:publish'],
  'PUT /social/occasions/builtin/:key': ['social:publish'],
  'POST /social/occasions/dismiss': ['social:publish'],
  'POST /social/occasions/prepare': ['social:publish'], // tạo bài NHÁP của người bấm, không hẹn/đăng
  'GET /social/school-profile': ['social:publish'],
  'PUT /social/school-profile': ['social:publish'],
  'POST /social/cards/variants': ['social:publish'],

  // Bước 35: kết thúc năm học. Trình hướng dẫn cần cả score:read:all (dùng kết quả cuối năm) nên ADMIN chỉ xem trạng thái.
  'GET /rollover/status': ['academic:manage'],
  'GET /rollover/check': ['academic:manage', 'score:read:all'],
  'GET /rollover/draft': ['academic:manage', 'score:read:all'],
  'POST /rollover/preview': ['academic:manage', 'score:read:all'],
  'POST /rollover': ['academic:manage', 'score:read:all'],
  'POST /rollover/:id/undo': ['academic:manage', 'score:read:all'],
  'GET /rollover/pending': ['academic:manage', 'score:read:all'],
  'POST /rollover/pending/place': ['academic:manage', 'score:read:all'],
  // Bước 20 – thông báo theo đối tượng, hộp thông báo.
  'GET /announcements/inbox': 'self', // thông báo đúng đối tượng của chính mình + thông báo hệ thống của mình
  'GET /announcements/unread-count': 'self',
  'POST /announcements/inbox/read': 'self', // chỉ mục mình thấy / của chính mình
  'GET /announcements/targets': ['announcement:send'],
  'GET /announcements/sent': ['announcement:send'],
  'POST /announcements/important-preview': ['announcement:send'], // bước 43: lượt "quan trọng" còn lại + số người nhận email
  'POST /announcements': ['announcement:send|announcement:manage'], // giáo viên: lớp mình dạy/chủ nhiệm; announcement:manage: mọi đối tượng
  'DELETE /announcements/:id': ['announcement:send|announcement:manage'], // người gửi hoặc announcement:manage
  'PATCH /announcements/:id': ['announcement:send'], // bước 37: người gửi trong 24 giờ, BGH lúc nào cũng được; không đổi đối tượng sau khi gửi
  'POST /announcements/:id/cancel': ['announcement:send'], // chỉ khi đang hẹn giờ
  'GET /announcements/:id/revisions': ['announcement:send'], // người gửi và BGH
  'POST /announcements/:id/files/:fileId/access': 'self', // người thấy thông báo, người gửi, BGH; khác → 404; URL ký sẵn 5 phút

  // Thư viện số (bước 21): danh mục công khai chỉ tài liệu toàn trường; đọc phải đăng nhập và đúng đối tượng xem.
  'GET /public/library/home': 'public',
  'GET /public/library/items': 'public',
  'GET /public/library/items/:slug': 'public',
  'PUT /library/local-upload/:id': 'public', // chỉ driver local; token HMAC `put` trong query
  'GET /library/files/:id': 'public', // chỉ driver local; token HMAC `get` hết hạn 5 phút, cấp sau khi kiểm tra quyền
  'GET /library/items': 'self', // lọc theo đối tượng xem của chính mình
  'GET /library/items/by-slug/:slug': 'self',
  'POST /library/items/:id/access': 'self', // kiểm tra đối tượng xem mỗi lần cấp URL; giới hạn 30/phút
  'PUT /library/items/:id/progress': 'self',
  'PUT /library/items/:id/favorite': 'self',
  'DELETE /library/items/:id/favorite': 'self',
  'GET /library/me': 'self',
  'GET /library/form-options': ['library:submit|library:manage'], // hoặc library:manage
  'GET /library/submissions': ['library:submit|library:manage'], // scope=all cần library:manage
  'POST /library/items': ['library:submit'],
  'GET /library/items/:id': ['library:submit'], // tài liệu của mình; library:manage mọi tài liệu
  'PATCH /library/items/:id': ['library:submit'], // của mình khi nháp/bị từ chối; library:manage mọi lúc
  'DELETE /library/items/:id': ['library:submit'],
  'POST /library/items/:id/upload': ['library:submit'],
  'POST /library/items/:id/upload/complete': ['library:submit'],
  'POST /library/items/:id/submit': ['library:submit'],
  'POST /library/items/:id/review': ['library:manage'],
  'POST /library/items/:id/reindex': ['library:manage'], // bước 41: lập chỉ mục chữ lại (chỉ PDF đã có tệp)
  'GET /library/categories': ['library:manage'],
  'POST /library/categories': ['library:manage'],
  'PATCH /library/categories/:id': ['library:manage'],
  'DELETE /library/categories/:id': ['library:manage'],
  'GET /library/stats': ['library:manage'],
  // Bước 44: báo tài liệu có vấn đề (ai đọc được thì báo được), dựng bìa từ trang đầu PDF, trợ lý tìm tài liệu.
  'POST /library/items/:id/report': 'self', // canRead trước, mỗi người một lần, giới hạn library-report
  'GET /library/items/:id/reports': ['library:manage'],
  'POST /library/items/:id/cover-from-pdf': ['library:submit'], // của mình khi nháp/bị từ chối; library:manage mọi lúc
  'GET /library/sources': ['library:manage'],
  'POST /library/sources': ['library:manage'],
  'PATCH /library/sources/:id': ['library:manage'],
  'DELETE /library/sources/:id': ['library:manage'],
  'GET /library/candidates': ['library:manage'],
  'GET /library/candidates/:id': ['library:manage'],
  'POST /library/candidates/:id/preview': ['library:manage'], // URL ký sẵn 5 phút (tệp, bìa dự kiến, đáp án)
  'POST /library/candidates/:id/approve': ['library:manage'], // danh sách kiểm bắt buộc; PENDING → APPROVED có điều kiện
  'POST /library/candidates/:id/reject': ['library:manage'], // lý do bắt buộc
  'POST /library/scout/requests': ['library:manage'], // bước 45: yêu cầu đề xuất thêm (số lượng, định hướng, ghi chú); 202, chạy nền
  'GET /library/scout/requests/status': ['library:manage'], // lượt đang chạy, số còn lại hôm nay, 10 lượt gần nhất, danh sách môn
  'GET /library/candidate-files/:id': 'public', // chỉ driver local; token HMAC `get` 5 phút, cấp sau khi kiểm library:manage

  // Trắc nghiệm ôn tập (bước 22): không tính vào điểm. Học sinh làm bài đúng đối tượng; đề không có đáp án đúng.
  'GET /quizzes/available': 'student', // chỉ học sinh; quiz đang mở đúng đối tượng + các lần làm của chính mình
  'POST /quizzes/:id/attempts': 'student', // chỉ học sinh đúng đối tượng (khác → 403); hết số lần → 409; giới hạn quiz-start
  'GET /quizzes/attempts/:attemptId': 'self', // chỉ lần làm của chính mình
  'PUT /quizzes/attempts/:attemptId/answers': 'self', // quá giờ → tự nộp + 409; giới hạn quiz-write
  'POST /quizzes/attempts/:attemptId/submit': 'self', // chấm ở server; quá giờ → 409
  'GET /quizzes/form-options': ['quiz:create|quiz:manage'], // hoặc quiz:manage
  'GET /quizzes/manage': ['quiz:create|quiz:manage'], // scope=all cần quiz:manage
  'GET /quizzes/import-template': ['quiz:create|quiz:manage'],
  'POST /quizzes/images': ['quiz:create|quiz:manage'],
  'POST /quizzes/images/:mediaId/complete': ['quiz:create|quiz:manage'],
  'POST /quizzes': ['quiz:create|quiz:manage'], // giáo viên: môn mình dạy, khối/lớp mình dạy; quiz:manage: mọi đối tượng
  'GET /quizzes/:id': ['quiz:create|quiz:manage'], // người soạn hoặc quiz:manage (có đáp án đúng)
  'PATCH /quizzes/:id': ['quiz:create|quiz:manage'],
  'PUT /quizzes/:id/questions': ['quiz:create|quiz:manage'], // khoá khi đã có lượt làm
  'POST /quizzes/:id/status': ['quiz:create|quiz:manage'],
  'POST /quizzes/:id/ai-draft': ['quiz:create|quiz:manage'], // bước 41: AI soạn NHÁP (không lưu); quyền như sửa câu hỏi; 10 lần/giờ/người
  'DELETE /quizzes/:id': ['quiz:create|quiz:manage'],
  'GET /quizzes/:id/stats': ['quiz:create|quiz:manage'],
  'GET /quizzes/:id/not-started': ['quiz:create|quiz:manage'], // bước 37: học sinh trong đối tượng chưa nộp
  'GET /quizzes/:id/not-started/export': ['quiz:create|quiz:manage'], // Excel, mọi ô qua safeCell
  'POST /quizzes/:id/import/preview': ['quiz:create|quiz:manage'],
  'POST /quizzes/import/:previewId/confirm': ['quiz:create|quiz:manage'], // chỉ người tải lên, dùng một lần

  'GET /telegram/link': 'self',
  'POST /telegram/link-code': 'self',
  'DELETE /telegram/link': 'self',

  'GET /users': ['user:manage'],
  'POST /users': ['user:manage'],
  'PATCH /users/:id': ['user:manage'],
  'POST /users/:id/profile': ['user:manage'],
  'PATCH /users/:id/status': ['user:manage'],
  'POST /users/:id/reset-password': ['user:manage'],
  // Bước 26: phiên đăng nhập, buộc đăng xuất, khoá/đăng xuất hàng loạt (nhập lại mật khẩu).
  'GET /users/:id/sessions': ['user:manage'],
  'DELETE /users/:id/sessions/:sessionId': ['user:manage'],
  'POST /users/:id/logout-all': ['user:manage'],
  'POST /users/bulk-action': ['user:manage'],

  // Trung tâm giám sát (bước 26): xem system:read; thao tác hệ thống setting:manage; gỡ chặn user:manage.
  'GET /monitoring/overview': ['system:read'],
  'GET /monitoring/tables': ['system:read'], // bước 37: dung lượng các bảng lớn nhất
  'GET /monitoring/agent': ['system:read'], // bước 27: thống kê AI Agent, chỉ số lượng và tên tool
  'POST /monitoring/check-now': ['setting:manage'], // 6 lượt/phút mỗi người
  'GET /monitoring/alerts': ['system:read'],
  'POST /monitoring/alerts/:id/resolve': ['setting:manage'],
  'GET /monitoring/errors': ['system:read'],
  'POST /monitoring/errors/:id/resolve': ['setting:manage'],
  'GET /monitoring/jobs/failed': ['system:read'],
  'POST /monitoring/jobs/:queue/:jobId/retry': ['setting:manage'],
  'GET /monitoring/security': ['system:read'],
  'DELETE /monitoring/blocked/:limit/:id': ['user:manage'],

  // Sao lưu CSDL (bước 32): xem system:read; sao lưu ngay, tải về (nhập lại mật khẩu) setting:manage. Không có khôi phục.
  'GET /backups': ['system:read'],
  'POST /backups': ['setting:manage'],
  'POST /backups/:id/download': ['setting:manage'],
  'GET /backups/files/:id': 'public', // chỉ driver local; token HMAC `get` 5 phút, chỉ nhận khoá backup-…
};
